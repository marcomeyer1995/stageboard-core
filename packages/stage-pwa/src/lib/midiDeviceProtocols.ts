/**
 * The MIDI vocabulary of the devices StageBoard talks to over WebMIDI, as far as the **cue editor** still needs it (its command lists:
 * stomp names, knob names, `deviceCommands/`). Sending and reading back are the devices' add-ons since #964 (`addons/kemper`,
 * `nux-mg30`, `boss-rc500`: `event` sends, `decode` reads back for the cue recorder - the same work script on a tablet and on a laptop
 * host). Keep these names in step with the add-ons' tables until the editor's commands come from the add-ons' manifests too.
 */

/** Own dedicated capabilities, not among `capability.ts`'s core `CAPABILITIES` (a device-specific
 * plugin brings its own - see each translator's doc comment). */
export const KEMPER_CAPABILITY = 'kemper-control'
export const MG30_CAPABILITY = 'mg30-control'
export const RC500_CAPABILITY = 'rc500-control'
export const CQ18T_CAPABILITY = 'cq18t-control'

/** The Kemper Profiler's "Table 1" plain MIDI CC layer (kemper-profiler-midi-parameter-
 * documentation.pdf, also `~/Device Emulators/Kemper Emulator/kemper_emulator/cc_map.py`) - the
 * NRPN/SysEx layers (continuous parameters, rig renaming) aren't implemented yet. */
export const KEMPER_CC = {
  performancePreselect: 47,
  slot: [50, 51, 52, 53, 54], // index 0 = slot 1 ... index 4 = slot 5
  tuner: 31,
} as const

export const KEMPER_STOMP_CC: Record<string, number> = { A: 17, B: 18, C: 19, D: 20, X: 22, MOD: 24, DELAY: 26, REVERB: 28, ALL: 16 }

