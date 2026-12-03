import { CAPABILITIES, type PluginInstallation } from 'shared-types'

/**
 * What StageBoard itself does that used to be "installed" like an add-on (Marco, 2026-11-30): MIDI input, beat detection, MIDI clock,
 * MIDI controllers, OSC input and the announcements. None of them brings code of its own - it is in the app - so they are not in the
 * add-on catalog and no band stores them: they are always there, as providers of their capabilities (routing, timing, the device setup
 * read them like any provider). Whether one is used is decided where it belongs: a device set up for it (MIDI clock, controllers, OSC
 * input), the band settings (announcements).
 */
export const PLATFORM_FEATURES: readonly PluginInstallation[] = ([
  {
    id: 'generic-webmidi',
    name: 'Generic WebMIDI Input',
    version: '0.0.1',
    runtime: 'device',
    capabilities: [CAPABILITIES.midiInput],
    transports: [
      {
        id: 'usb-midi',
        label: 'USB-MIDI',
        fields: [{ key: 'midiOutputId', label: 'MIDI-Ausgang', type: 'text' }],
      },
    ],
    // No namePattern - a true catch-all, matching any WebMIDI input (#106). A device-specific
    // plugin (Kemper, RC-500, ...) declaring its own namePattern takes priority over this one -
    // see shared-types' hardwareMatching.ts.
    hardwareIds: [{ kind: 'webmidi' }],
  },
  {
    id: 'music-tempo-beat-detection',
    name: 'Music-Tempo Beat-Erkennung',
    version: '1.0.0',
    // `music-tempo`, a small MIT-licensed npm package bundled into stage-pwa (analyzeTrack.ts), loaded by a dynamic import() when
    // "Track analysieren" runs.
    runtime: 'device',
    capabilities: [CAPABILITIES.audioAnalysis],
    transports: [],
    hardwareIds: [],
  },
  {
    id: 'midi-clock',
    name: 'MIDI-Clock',
    version: '0.0.1',
    runtime: 'device',
    // Generic (#478, Marco 2026-10-13): one "MIDI-Clock" device per piece of gear that should
    // follow the song tempo, bound to that gear's MIDI port - its own capability, no switch on the
    // gear's own device. 24 ticks per beat need exact timing: sent with WebMIDI timestamps.
    capabilities: [CAPABILITIES.midiClock],
    timing: [{ capability: CAPABILITIES.midiClock, timingClass: 'realtime', honoursScheduledAt: true }],
    transports: [
      {
        id: 'usb-midi',
        label: 'USB-MIDI',
        fields: [{ key: 'midiOutputId', label: 'MIDI-Ausgang', type: 'midi-output' }],
      },
    ],
    // Nothing to detect: the port belongs to the gear (Kemper, RC-500 …), whose own plugin claims it.
    hardwareIds: [],
  },
  {
    id: 'midi-controller',
    name: 'MIDI-Controller',
    version: '0.0.1',
    runtime: 'device',
    // Generic (#547, docs/23 §7): a foot controller, pad or keyboard plugged into a tablet - its
    // buttons trigger actions ("Knöpfe belegen" in the device's ⋯). Listens only; sends nothing.
    capabilities: [CAPABILITIES.midiController],
    transports: [
      {
        id: 'usb-midi',
        label: 'USB-MIDI',
        fields: [{ key: 'midiInputId', label: 'MIDI-Eingang', type: 'midi-input' }],
      },
    ],
    hardwareIds: [],
  },
  {
    id: 'osc-input',
    name: 'OSC-Eingang (Trigger)',
    version: '0.1.0',
    // OSC as a trigger (#484, docs/23 §4): a controller (TouchOSC, a lighting desk, a Stream Deck)
    // sends to the Host's OSC port (8000); its buttons fire actions like a pedal or a MIDI
    // controller - "Knöpfe belegen" in Bühnentechnik. A transport without fields: the host's port
    // is fixed (STAGEBOARD_OSC_IN_PORT) - it makes this a driver, offered as a device type.
    runtime: 'host',
    capabilities: ['osc-input'],
    transports: [{ id: 'network-osc-in', label: 'Netzwerk (OSC an den Host)', fields: [] }],
    hardwareIds: [],
  },
  {
    id: 'section-announcements',
    name: 'Ansagen der Songteile',
    version: '0.0.1',
    // "Chorus", "Bridge" a bar before the part, in the in-ears (#63): built into stage-pwa
    // (useAnnouncementDriver.ts), switched in the band settings; the voice comes from piper-speech.
    runtime: 'device',
    capabilities: [CAPABILITIES.sectionAnnouncements],
    timing: [{ capability: CAPABILITIES.sectionAnnouncements, timingClass: 'sample', honoursScheduledAt: false }],
    transports: [],
    hardwareIds: [],
  },
] as Array<Omit<PluginInstallation, 'installedAt' | 'enabled'>>).map((feature) => ({ ...feature, enabled: true, installedAt: 0 }))

/** Whether this id is one of StageBoard's own features rather than an add-on. */
export const isPlatformFeature = (id: string): boolean => PLATFORM_FEATURES.some((feature) => feature.id === id)

/** The host job a platform feature with work on the host runs as (#769) - what the host's capabilities say about it. */
const HOST_JOBS: Readonly<Record<string, string>> = { 'osc-input': 'osc-in' }
export const hostJobOf = (id: string): string | undefined => HOST_JOBS[id]
