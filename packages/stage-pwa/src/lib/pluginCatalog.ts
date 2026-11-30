import i18n from '../i18n'
import { CAPABILITIES, type AddonManifest, type PluginInstallation } from 'shared-types'
import { BUILTIN_MANIFESTS } from './addonUi/builtinAddons'

/** What each capability does, in the band's words - the ids themselves ("click-track") are for
 * developers and stay off the screens (System cleanup, 2026-10-16). */
const CAPABILITY_LABEL: Record<string, string> = {
  [CAPABILITIES.mixer]: 'Mischpult',
  [CAPABILITIES.lighting]: 'Licht',
  [CAPABILITIES.showControl]: 'Show-Steuerung',
  [CAPABILITIES.midiInput]: 'MIDI-Eingang',
  [CAPABILITIES.audioPlayback]: 'Backing-Track',
  [CAPABILITIES.clickTrack]: 'Klick',
  [CAPABILITIES.backup]: 'Backup',
  [CAPABILITIES.audioAnalysis]: 'Track-Analyse',
  [CAPABILITIES.midiClock]: 'MIDI-Clock',
  // OSC (#484): sending to lighting/video software, and a controller's buttons as triggers.
  osc: 'OSC senden',
  'osc-input': 'OSC-Trigger',
  [CAPABILITIES.midiController]: 'MIDI-Controller',
  [CAPABILITIES.speechSynthesis]: 'Sprachausgabe',
  [CAPABILITIES.stemSeparation]: 'Spuren trennen',
  [CAPABILITIES.sectionAnnouncements]: 'Ansagen',
  [CAPABILITIES.chordImport]: 'Akkord-Import',
  [CAPABILITIES.videoDownload]: 'YouTube-Download',
}

/** A plugin's capabilities as one readable line. A device's own capability ("kemper-control",
 * one per device - see the catalog below) reads "Gerätesteuerung"; any other unknown id (a newer
 * plugin) shows as it is. */
/** Ids whose catalog name is translated (#456) - device names like "Kemper Profiler" stay as they are. */
const TRANSLATED_NAMES = new Set(['music-tempo-beat-detection', 'midi-clock', 'midi-controller', 'piper-speech', 'osc', 'osc-input', 'stem-separation', 'youtube-download', 'section-announcements'])

/** A plug-in's name in this device's language - the stored name for the rest. */
export function pluginName(plugin: { id: string; name: string }): string {
  return TRANSLATED_NAMES.has(plugin.id) ? i18n.t(`addons:names.${plugin.id}` as 'addons:names.osc', { defaultValue: plugin.name }) : plugin.name
}

/** The catalog's own texts (transport names, field labels, discovery instructions) as stored with
 * each installation - in German, the language they were written in - shown in this device's
 * language (#456). A text not listed here (a newer plugin's) shows as it is. */
const CATALOG_TEXT: Record<string, string> = {
  'Netzwerk (OSC)': 'networkOsc',
  'Netzwerk (WebSocket)': 'networkWs',
  'Netzwerk (OSC an den Host)': 'networkOscIn',
  'MIDI-Ausgang': 'midiOut',
  'MIDI-Eingang': 'midiIn',
  'MIDI-Kanal (1-16)': 'midiChannel',
  'IP-Adresse': 'ip',
  'Host (IP oder Name)': 'hostOrName',
  'Tuner am Kemper kurz an- und wieder ausschalten.': 'discoverKemper',
  'Master-Mute am Pult kurz an- und wieder ausschalten.': 'discoverCq18t',
}

export function catalogText(text: string): string {
  const key = CATALOG_TEXT[text]
  return key ? i18n.t(`plugins:catalog.${key}` as 'plugins:catalog.ip') : text
}

export function capabilitiesLabel(capabilities: readonly string[]): string {
  return capabilities
    .map((capability) =>
      CAPABILITY_LABEL[capability] ? i18n.t(`hardware:cap.${capability}`, { defaultValue: CAPABILITY_LABEL[capability] }) : capability.endsWith('-control') ? i18n.t('hardware:cap.device-control') : capability,
    )
    .join(', ')
}

/**
 * Stand-ins that only log what they receive (System analysis, 2026-10-16): a fake mixer and a fake
 * light. Only the dev app (and `vite dev`) offers them - in the release app and the browser they
 * can't be installed, and where one already is, its card says "Test".
 */
export const TEST_PLUGIN_IDS: readonly string[] = ['mock-mixer', 'mock-lighting']

/** The dev app's build (docs/03 §0c) sets VITE_DEV_APP=1. */
export const SHOW_TEST_PLUGINS = import.meta.env.DEV || import.meta.env.VITE_DEV_APP === '1'

/** Legally risky add-ons (#546, docs/16): Ultimate Guitar import and YouTube download. A sale build
 * (VITE_SALE_BUILD=1) doesn't offer them - before a real sale their code has to go entirely. */
export const SALE_BUILD_LEFT_OUT: readonly string[] = ['ultimate-guitar-import', 'youtube-download']
export const SALE_BUILD = import.meta.env.VITE_SALE_BUILD === '1'

export function isTestPlugin(id: string): boolean {
  return TEST_PLUGIN_IDS.includes(id)
}

/** Where a plugin is listed in System (2026-10-16): a driver talks to gear over a transport (MIDI,
 * network) and sits under Bühnentechnik; a test stand-in under Diagnose; the rest are Add-ons. */
export type PluginKind = 'extensions' | 'drivers' | 'test'

export function pluginKind(plugin: { id: string; transports?: readonly unknown[] }): PluginKind {
  if (isTestPlugin(plugin.id)) return 'test'
  return (plugin.transports ?? []).length > 0 ? 'drivers' : 'extensions'
}

/** The catalog this build offers to install. */
export function installableCatalog(showTestPlugins = SHOW_TEST_PLUGINS, saleBuild = SALE_BUILD): typeof PLUGIN_CATALOG {
  return PLUGIN_CATALOG.filter((entry) => (showTestPlugins || !isTestPlugin(entry.id)) && !(saleBuild && SALE_BUILD_LEFT_OUT.includes(entry.id)))
}

/** What a band's installation of a built-in add-on copies from its manifest. */
function catalogEntryOf(manifest: AddonManifest): Omit<PluginInstallation, 'installedAt' | 'enabled'> {
  const { id, name, version, runtime, capabilities, transports, hardwareIds, discoveryTrigger, timing, apiVersion, permissions, helpers } = manifest
  return {
    id, name, version, runtime, capabilities, transports, hardwareIds,
    ...(discoveryTrigger ? { discoveryTrigger } : {}),
    ...(timing ? { timing } : {}),
    ...(apiVersion !== undefined ? { apiVersion } : {}),
    ...(permissions ? { permissions } : {}),
    ...(helpers ? { helpers } : {}),
  }
}

/**
 * The plugins a band can add without a plugin repository yet. Installing one writes a
 * document that replicates across the stage mesh - every other tablet and the
 * Host pick it up (docs/01).
 *
 * Shared between `PluginManager.tsx` (System → Add-ons, direct install/manage) and the guided
 * Hardware Setup Wizard's "type" step (`DeviceSetupWizard.tsx`) - picking a device type there
 * installs (or reuses) the matching catalog entry inline, rather than sending the admin to a
 * separate screen first.
 */
export const PLUGIN_CATALOG: Array<Omit<PluginInstallation, 'installedAt' | 'enabled'>> = [
  // The add-ons that ship with StageBoard, each described once - by the manifest in its own folder (addons/<id>/manifest.json).
  ...BUILTIN_MANIFESTS.filter((manifest) => manifest.capabilities.length > 0).map(catalogEntryOf),
  {
    id: 'mock-mixer',
    name: 'Mock Mixer',
    version: '0.0.1',
    // 'both': a real host-hosted mixer adapter (mockMixerPlugin.ts, node-host) AND a
    // client-runtime Translator (clientTranslator.ts) sharing one manifest - #98. Which one
    // actually executes a given trigger is now the Logical Device's own executionTarget, not a
    // separate HardwareSetup routing decision.
    runtime: 'both',
    capabilities: [CAPABILITIES.mixer],
    // In-ear levels: a few tens of ms don't matter (docs/21 §2).
    timing: [{ capability: CAPABILITIES.mixer, timingClass: 'soft', honoursScheduledAt: false }],
    // Example transport (#100) - a real mixer adapter would offer this so a tablet claimed as
    // its executor can pick which desk it's actually talking to.
    transports: [
      {
        id: 'network-osc',
        label: 'Netzwerk (OSC)',
        fields: [
          { key: 'host', label: 'Host', type: 'text' },
          { key: 'port', label: 'Port', type: 'number' },
        ],
      },
    ],
    hardwareIds: [],
  },
  {
    id: 'cq18t-mixer',
    name: 'Allen & Heath CQ-18T',
    version: '0.0.1',
    runtime: 'device',
    // Own dedicated capability (cq18tTranslator.ts) - see its own doc comment for why not
    // CAPABILITIES.mixer (that slot is a fixed, single local translator, not plugin-swappable).
    capabilities: ['cq18t-control'],
    // An in-ear mixer: soft (docs/21 §2), though its NRPNs go out timestamped anyway (#477).
    timing: [{ capability: 'cq18t-control', timingClass: 'soft', honoursScheduledAt: true }],
    transports: [
      {
        id: 'usb-midi',
        label: 'USB-MIDI',
        fields: [
          { key: 'midiOutputId', label: 'MIDI-Ausgang', type: 'text' },
          { key: 'midiChannel', label: 'MIDI-Kanal (1-16)', type: 'number' },
        ],
      },
    ],
    hardwareIds: [{ kind: 'webmidi', namePattern: 'CQ-18T' }],
    // Main LR mute toggled on then off - the exact 8-CC (2x NRPN set) sequence a musician
    // produces by pressing the master mute button twice on the real console, reused as-is by
    // cq18tTranslator.ts's own setMute('main', ...) action.
    discoveryTrigger: {
      instruction: 'Master-Mute am Pult kurz an- und wieder ausschalten.',
      matchCcSequence: [
        { cc: 99, value: 0x00 },
        { cc: 98, value: 0x44 },
        { cc: 6, value: 0x00 },
        { cc: 38, value: 0x01 },
        { cc: 99, value: 0x00 },
        { cc: 98, value: 0x44 },
        { cc: 6, value: 0x00 },
        { cc: 38, value: 0x00 },
      ],
      timeoutMs: 15000,
    },
  },
  {
    id: 'soundcraft-ui24r',
    name: 'Soundcraft Ui24R',
    version: '0.0.1',
    runtime: 'device',
    // Own dedicated capability (ui24rTranslator.ts), same reasoning cq18t-mixer above
    // already documents for why not CAPABILITIES.mixer.
    capabilities: ['ui24r-control'],
    // WebSocket, acts on receipt - the core waits for the moment before calling it.
    timing: [{ capability: 'ui24r-control', timingClass: 'soft', honoursScheduledAt: false }],
    transports: [
      {
        id: 'network-ws',
        label: 'Netzwerk (WebSocket)',
        fields: [
          { key: 'host', label: 'IP-Adresse', type: 'text' },
          { key: 'port', label: 'Port', type: 'number' },
        ],
      },
    ],
    // No hardwareIds - WebSocket, not WebMIDI/WebUSB, so nothing here can ever appear in
    // "Automatisch erkannt". Manual host/port entry only (wizard's Step 3 fallback) -
    // graceful degradation, not a gap: every other device-specific plugin above still
    // auto-detects, this one just never will.
    hardwareIds: [],
    // No discoveryTrigger - Discovery Mode is WebMIDI-only end to end.
  },
  {
    id: 'mock-lighting',
    name: 'Mock Lighting (DMX)',
    version: '0.0.1',
    // 'both', same reasoning as mock-mixer above - #98.
    runtime: 'both',
    capabilities: [CAPABILITIES.lighting, CAPABILITIES.showControl],
    // Light is the case docs/21 was written for: realtime, calibratable with a light sensor
    // (full on, then off again). A real DMX plugin would also declare its interface's latency.
    timing: [
      {
        capability: CAPABILITIES.lighting,
        timingClass: 'realtime',
        honoursScheduledAt: false,
        calibration: { stimulus: { type: 'calibration.flash' }, reset: { type: 'calibration.dark' }, detectableBy: ['light'] },
      },
      { capability: CAPABILITIES.showControl, timingClass: 'realtime', honoursScheduledAt: false },
    ],
    transports: [],
    hardwareIds: [],
  },
]

/** The catalog's own manifest for a built-in add-on - undefined for an add-on from elsewhere. */
export function catalogEntry(id: string): (typeof PLUGIN_CATALOG)[number] | undefined {
  return PLUGIN_CATALOG.find((entry) => entry.id === id)
}
