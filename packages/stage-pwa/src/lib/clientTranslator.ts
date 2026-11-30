import i18n from '../i18n'
import { CAPABILITIES, type CapabilityId, type PluginInstallation, type ShowControlEvent, type ShowControlResult } from 'shared-types'
import { knownAddons } from './addonUi/addonRegistry'
import { CQ18T_CAPABILITY, cq18tTranslator } from './cq18tTranslator'
import { addonDeviceTranslator } from './addonWork/deviceTranslator'
import { MIDI_CLOCK_CAPABILITY, midiClockTranslator } from './midiClockOutputs'
import { UI24R_CAPABILITY, ui24rTranslator } from './ui24rTranslator'
import { useLocalLightingStore } from '../store/useLocalLightingStore'
import { useLocalMixerStore } from '../store/useLocalMixerStore'

/**
 * The `click-track` capability's own Translator (#231) - unlike every other entry in
 * `TRANSLATORS` below, `click-track`/`audio-playback` normally need no Translator at all
 * (`supportsLocalExecution`'s own doc comment: a browser-native API does the job). The one
 * exception is this single event: pushing the current entry's auto-stop point forward by N
 * bars, fired from CustomTriggerWidget (dashboard button) or, once that binding exists, a
 * footswitch/MIDI controller - both reuse this exact generic dispatch path, no new mechanism.
 * Routes to Gig's `extendClickTrack` (queue.ts, Master-gated) or Practice's
 * `practiceExtendClickTrack` (practiceQueue.ts, ungated) depending on the current session mode -
 * this module has no React context to read `useShowMode()` from, so it checks the plain store
 * directly instead, same as `useAppModeStore.ts`'s own `isModePlaying` does.
 *
 * `queue.ts`/`practiceQueue.ts`/`useAppModeStore.ts` are all deliberately dynamic `import()`s
 * here, not static ones - every other Translator in this file only ever needs
 * `useLogicalDevicesStore`/`useDeviceTransportConfigStore` (both mocked in every driver/widget
 * test that touches this module), while these three transitively construct a real workspace
 * PouchDB at module load (`useWorkspaceStore.ts` -> `workspaceDb.ts`) - a static import broke
 * every test exercising this file that doesn't itself mock that whole chain (found while
 * implementing this very translator, 2026-09-16).
 *
 * Only the press (`active` absent or `true`) does anything - a momentary trigger's release
 * (`active: false`) is deliberately ignored, since extending is a one-shot action, not something
 * that should also fire again on release.
 */
async function applyClickTrackEvent(event: ShowControlEvent): Promise<ShowControlResult> {
  if (event.type !== 'click.extend') {
    return { status: 'error', message: `Unbekannter Click-Track-Befehl: ${event.type}` }
  }
  if (event.payload?.active === false) return { status: 'ok' }
  const bars = Number(event.payload?.bars)
  if (!Number.isInteger(bars) || bars <= 0) {
    return { status: 'error', message: i18n.t('plugins:msg.range', { what: 'click.extend', field: 'bars', range: i18n.t('plugins:positiveInt') }) }
  }
  const { useAppModeStore } = await import('../store/useAppModeStore')
  if (useAppModeStore.getState().mode === 'practice') {
    const { practiceExtendClickTrack } = await import('./practiceQueue')
    practiceExtendClickTrack(bars)
  } else {
    const { extendClickTrack } = await import('./queue')
    await extendClickTrack(bars)
  }
  return { status: 'ok', data: { bars } }
}

/**
 * What a client-side plugin does with a fired event, running entirely on this tablet - the
 * browser-side sibling of node-host's `IShowControlPlugin.trigger` (#98). Every entry here
 * corresponds 1:1 to a `runtime: 'device' | 'both'` catalog entry in PluginManager.tsx, and is
 * exactly what that plugin's Translator does today - the two mock capabilities' still-bundled
 * stand-in for a real plugin's own `ClientPluginModule.registerTranslator` (#101/#109), which a
 * *dynamically* loaded plugin provides instead, via `dynamicTranslators` below.
 */
export type Translator = (event: ShowControlEvent) => Promise<ShowControlResult> | ShowControlResult

const localMethods = () => import('./addonWork').then((module) => module.localAddonMethods)

const TRANSLATORS: Partial<Record<CapabilityId, Translator>> = {
  [CAPABILITIES.mixer]: (event) => useLocalMixerStore.getState().applyEvent(event),
  [CAPABILITIES.lighting]: (event) => useLocalLightingStore.getState().applyEvent(event),
  [CAPABILITIES.clickTrack]: applyClickTrackEvent,
  [CQ18T_CAPABILITY]: cq18tTranslator,
  [UI24R_CAPABILITY]: ui24rTranslator,
  [MIDI_CLOCK_CAPABILITY]: midiClockTranslator,
}

/**
 * The add-on of a MIDI device that brings `capability` (docs/36, #964) - one that ships with the app or one the band installed from its repository, the
 * same way: its work script, in a Worker of this device, turns the cue into the device's MIDI; the same script a laptop host runs for a device plugged
 * into it. Made once per add-on and capability.
 */
const deviceTranslators = new Map<string, Translator>()
function addonTranslator(capability: CapabilityId): Translator | null {
  const addon = knownAddons().find((candidate) => candidate.midiDevice && candidate.capabilities.includes(capability))
  if (!addon) return null
  const key = `${addon.id}:${capability}`
  let translator = deviceTranslators.get(key)
  if (!translator) {
    translator = addonDeviceTranslator(capability, addon.id, addon.name, localMethods)
    deviceTranslators.set(key, translator)
  }
  return translator
}

/**
 * Whether an enabled client-runtime plugin actually backs `capability` on this build - the
 * same gate `pluginProviding` (capabilities.ts) already applies to server plugins, mirrored
 * here so HardwareSetup routing can't silently promise local execution nothing implements
 * (found while building #10's admin UI: the ExecutionTarget picker offered any tablet for any
 * capability, including ones with only a mock local store and no real installed plugin at all).
 * An add-on's device translator counts like one written here - still gated on `enabled`.
 */
export function hasClientTranslator(installed: PluginInstallation[], capability: CapabilityId): boolean {
  if (!(capability in TRANSLATORS) && !addonTranslator(capability)) return false
  return installed.some(
    (plugin) =>
      plugin.enabled &&
      (plugin.runtime === 'device' || plugin.runtime === 'both') &&
      plugin.capabilities.includes(capability),
  )
}

/** Null whenever `hasClientTranslator` would be false for the same capability - callers that already checked it can assert non-null. */
export function getTranslator(capability: CapabilityId): Translator | null {
  return TRANSLATORS[capability] ?? addonTranslator(capability)
}

/**
 * Whether a tablet can meaningfully be the execution target for `capability` at all - either a
 * real client-runtime plugin backs it (`hasClientTranslator`), or - `audio-playback`/
 * `click-track` only - a browser-native API does the job with no plugin involved at all
 * (localAudioEngine.ts's `<audio>` element; clickEngine.ts's Web Audio scheduler, #25). Used to
 * gate both HardwareSetup routing and HardwareSetupManager's admin UI, so "route to a tablet" is
 * never offered/honored for a capability nothing can actually execute there.
 */
export function supportsLocalExecution(installed: PluginInstallation[], capability: CapabilityId): boolean {
  return (
    capability === CAPABILITIES.audioPlayback ||
    capability === CAPABILITIES.clickTrack ||
    hasClientTranslator(installed, capability)
  )
}
