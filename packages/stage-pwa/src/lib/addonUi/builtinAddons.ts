import { AddonManifestSchema, parseContributes, stateFieldLookup, type AddonManifest, type Contributes, type SlotId, type StateField, type StateFieldLookup } from 'shared-types'
// An add-on is one directory: manifest, work script, view script. The two scripts run in different places (the work script where the helpers are, the
// view script in the viewer's own Worker), so each side reads its own file from the same directory - until installing from a repository brings them (#17).
import youtubeManifest from '../../../../../addons/youtube-download/manifest.json'
import youtubeView from '../../../../../addons/youtube-download/view.js?raw'
import youtubeWork from '../../../../../addons/youtube-download/work.js?raw'
import stemManifest from '../../../../../addons/stem-separation/manifest.json'
import stemView from '../../../../../addons/stem-separation/view.js?raw'
import stemWork from '../../../../../addons/stem-separation/work.js?raw'
import oscManifest from '../../../../../addons/osc/manifest.json'
import oscView from '../../../../../addons/osc/view.js?raw'
import oscWork from '../../../../../addons/osc/work.js?raw'
import kemperManifest from '../../../../../addons/kemper-profiler/manifest.json'
import kemperWork from '../../../../../addons/kemper-profiler/work.js?raw'
import mg30Manifest from '../../../../../addons/nux-mg30/manifest.json'
import mg30Work from '../../../../../addons/nux-mg30/work.js?raw'
import rc500Manifest from '../../../../../addons/boss-rc500/manifest.json'
import rc500Work from '../../../../../addons/boss-rc500/work.js?raw'
import cq18tManifest from '../../../../../addons/cq18t-mixer/manifest.json'
import cq18tWork from '../../../../../addons/cq18t-mixer/work.js?raw'
import ui24rManifest from '../../../../../addons/soundcraft-ui24r/manifest.json'
import ui24rWork from '../../../../../addons/soundcraft-ui24r/work.js?raw'
import mockMixerManifest from '../../../../../addons/mock-mixer/manifest.json'
import mockMixerWork from '../../../../../addons/mock-mixer/work.js?raw'
import mockLightingManifest from '../../../../../addons/mock-lighting/manifest.json'
import mockLightingWork from '../../../../../addons/mock-lighting/work.js?raw'
import piperManifest from '../../../../../addons/piper-speech/manifest.json'
import ugManifest from '../../../../../addons/ultimate-guitar-import/manifest.json'
import metadataManifest from '../../../../../addons/metadata-lookup/manifest.json'

/**
 * Every add-on that ships with StageBoard, as its manifest says - checked against the one format every add-on has (`AddonManifestSchema`). The
 * catalog of what a band can install (pluginCatalog.ts) is read from here, so an add-on is described once, in its own folder.
 */
export const BUILTIN_MANIFESTS: readonly AddonManifest[] = [youtubeManifest, oscManifest, stemManifest, kemperManifest, mg30Manifest, rc500Manifest, cq18tManifest, ui24rManifest, mockMixerManifest, mockLightingManifest, piperManifest, ugManifest, metadataManifest].map((manifest) => AddonManifestSchema.parse(manifest))
const manifestOf = (id: string): AddonManifest => BUILTIN_MANIFESTS.find((manifest) => manifest.id === id)!

/** An add-on this device knows - one that ships with the app or one the band installed from its repository: what it declared, and its scripts. */
export interface Addon {
  id: string
  name: string
  contributes: Contributes
  /** The view script's source (docs/36 §2); empty for an add-on with no UI (a MIDI device's). */
  viewScript: string
  /** The work script's source: what this device runs when it answers the add-on's methods itself (no host can). */
  workScript: string
  /** Origins its images may come from: the `http:` permissions of its manifest. */
  imageOrigins: string[]
  permissions: string[]
  /** The capabilities it gives the band: what a device of it is. */
  capabilities: string[]
  /** The base capabilities it implements (manifest `implements`): a widget that needs `mixer` can drive a device of it. */
  implements: string[]
  /** It drives a MIDI device (manifest `midiDevice`): a cue for a device of it goes to its `event` method. */
  midiDevice: boolean
  /** It drives a network device over a WebSocket (manifest `wsDevice`): StageBoard holds the connection, the add-on sends through it. */
  wsDevice: boolean
}

/** The state fields of an add-on's devices (docs/36 §5a): what they declared, and what a base capability it implements defines. */
export function addonStateFields(addon: Pick<Addon, 'contributes' | 'implements'>): StateFieldLookup {
  return stateFieldLookup(Object.assign({}, ...addon.contributes.devices.map((device) => device.state)) as Record<string, StateField>, addon.implements)
}

export function addonFromManifest(manifest: AddonManifest, viewScript: string, workScript: string): Addon {
  const permissions = manifest.permissions ?? []
  return {
    id: manifest.id,
    name: manifest.name,
    contributes: parseContributes(manifest.contributes).contributes,
    viewScript,
    workScript,
    imageOrigins: permissions.filter((p) => p.startsWith('http:')).map((p) => p.slice('http:'.length)),
    permissions,
    capabilities: manifest.capabilities,
    implements: manifest.implements ?? [],
    midiDevice: manifest.midiDevice === true,
    wsDevice: manifest.wsDevice === true,
  }
}

export const BUILTIN_ADDONS: readonly Addon[] = [addonFromManifest(manifestOf('youtube-download'), youtubeView, youtubeWork), addonFromManifest(manifestOf('osc'), oscView, oscWork), addonFromManifest(manifestOf('stem-separation'), stemView, stemWork), addonFromManifest(manifestOf('kemper-profiler'), '', kemperWork), addonFromManifest(manifestOf('nux-mg30'), '', mg30Work), addonFromManifest(manifestOf('boss-rc500'), '', rc500Work), addonFromManifest(manifestOf('cq18t-mixer'), '', cq18tWork), addonFromManifest(manifestOf('soundcraft-ui24r'), '', ui24rWork), addonFromManifest(manifestOf('mock-mixer'), '', mockMixerWork), addonFromManifest(manifestOf('mock-lighting'), '', mockLightingWork)]

/** The installed add-ons that fill `slot`, with the entry each declared for it - in the order the band installed them. `addons`: the ones this device
 * knows (`useAddonRegistry`). */
export function addonsForSlot(slot: SlotId, installedIds: readonly string[], addons: readonly Addon[] = BUILTIN_ADDONS): { addon: Addon; entry: { id: string; title: string; icon?: string } }[] {
  return addons.filter((addon) => installedIds.includes(addon.id)).flatMap((addon) => addon.contributes.ui.filter((ui) => ui.slot === slot).map((ui) => ({ addon, entry: { id: ui.id, title: ui.title, ...(ui.icon ? { icon: ui.icon } : {}) } })))
}
