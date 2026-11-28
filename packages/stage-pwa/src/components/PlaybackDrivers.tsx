import { useSectionJumpDriver } from '../lib/sectionJump'
import { useAlignmentDriver } from '../lib/useAlignmentDriver'
import { useAnnouncementDriver } from '../lib/useAnnouncementDriver'
import { useNativeOutputWarmup } from '../lib/useNativeOutputWarmup'
import { useAudioOutputDriver } from '../lib/useAudioOutputDriver'
import { useAutoStopDriver } from '../lib/useAutoStopDriver'
import { useClickOutputDriver } from '../lib/useClickOutputDriver'
import { useCueScheduler } from '../lib/useCueScheduler'
import { useFootswitch } from '../lib/useFootswitch'
import { useMidiClock } from '../lib/useMidiClock'
import { useHostMidiControllers, useMidiControllers } from '../lib/useMidiControllers'
import { useOscInput } from '../lib/useOscInput'
import { useSwitchSync } from '../lib/switchSync'
import { useMasterSelfCheck } from '../lib/useMasterSelfCheck'
import { useSongAlerts } from '../lib/useSongAlerts'
import { useStallMonitor } from '../lib/useStallMonitor'
import { useStemPlaybackDriver } from '../lib/useStemPlaybackDriver'
import { useTrackDurationBackfill } from '../lib/useTrackDurationBackfill'
import { useNativeTrackDriver } from '../lib/engine/useNativeTrackDriver'

/**
 * The always-on playback hooks that follow the song time (useShowMode's elapsed time re-renders
 * its caller on every animation frame while a song plays). They used to sit in App itself - and a
 * hook re-renders the component it is in, so the whole screen (status bar, dashboard, every widget,
 * the grid) re-rendered about 60 times a second during every song. Here they re-render only this
 * component, which draws nothing. The master self-check (#378) is here for the same reason: it
 * re-checks every 2 s, which re-rendered the whole app every 2 s.
 *
 * Mounted once by App on every screen, like before (they must keep running whichever tab is open -
 * see each hook's doc comment). Keep the order: useAutoStopDriver relies on useAudioOutputDriver's
 * load effect running first (FrameDrivers, a child, runs its effects first).
 */
export function PlaybackDrivers({ footswitchActive }: { footswitchActive: boolean }) {
  // The native output runs from the start, so the first beats of the first song already use it.
  useNativeOutputWarmup()
  // Bluetooth foot switch / keyboard (#27): only on the dashboards, not while arranging them.
  useFootswitch(footswitchActive)
  // Buttons of MIDI controllers plugged in here (#547): the same actions as pedal keys.
  useMidiControllers()
  useHostMidiControllers()
  useOscInput()
  // Switch states band-wide (docs/23 §11.5): a held blinder lights its button on every tablet.
  useSwitchSync()
  // Song alerts `{alert: ...}` flash on this device when the song passes them (#26).
  useSongAlerts()
  useCueScheduler()
  // MIDI beat clock to the MIDI-Clock devices this device drives (#478).
  useMidiClock()
  // Main-thread stalls while a song plays - sets the cue look-ahead (#477, Diagnose tab).
  useStallMonitor()
  // Spoken section announcements next to the click (#63).
  useAnnouncementDriver()
  // "Abgleich nach Gehör" (docs/21 §4): clicks here while a session names this device.
  useAlignmentDriver()
  useAutoStopDriver()
  // Section jump and loop in the show (#479): folds passed jumps, queues a loop's way back.
  useSectionJumpDriver()
  useTrackDurationBackfill()
  useMasterSelfCheck()
  // The track in the native output's engine, when switched on (docs/30 §8h stage 4).
  useNativeTrackDriver()
  return <FrameDrivers />
}

/**
 * The drivers that follow the song clock on every frame while a song plays - track, stems, click
 * (#457). In a component of their own, so their 60 re-renders a second don't run every other hook
 * above with them. A child's effects run before its parent's, so the track's load effect still
 * comes before useAutoStopDriver's.
 */
function FrameDrivers() {
  useAudioOutputDriver()
  // Solo practice: the song's stems instead of its track, when switched on (docs/22 §3).
  useStemPlaybackDriver()
  useClickOutputDriver()
  return null
}
