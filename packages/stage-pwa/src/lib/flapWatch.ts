import { useEffect } from 'react'
import { hostTargetOf } from 'shared-types'
import { useStageMapStore } from '../store/useStageMapStore'
import { getHostTime } from './clockSync'
import { getDeviceId } from './deviceId'
import { fetchDeviceInfo } from './fetchDeviceInfo'
import { FlapTracker } from './flapTracker'
import { midiPresence } from './stageLive'
import { currentTargetWorld } from './targetWorld'
import { knownMidiOutputNames, watchMidiPorts } from './webMidiOutput'

/**
 * The flapping count of the stage map's live layer (#1036, docs/31 §9) that runs all the time, not only while "Prüfen" is open: a
 * port that dropped three times during the soundcheck is still "unstable" when someone looks at the map afterwards.
 *
 * Real-time budget (docs/26): plain module state - no store, no React state, nothing to render. The only work is a small GET of the
 * Host's device info every few seconds and only while a cable of the band's setups names a MIDI port; this device's own ports are
 * watched by the event of the browser instead.
 */
const POLL_MS = 5_000
const tracker = new FlapTracker()

/** The cables that are unstable at `now`: what the map's live layer marks. */
export function unstableLinkIds(now: number): Set<string> {
  return tracker.unstableKeys(now)
}

/** Test seam: forget everything that was seen. */
export function resetFlapWatchForTests(): void {
  tracker.clear()
}

function hasMidiCables(): boolean {
  return useStageMapStore.getState().setups.some((setup) => setup.links.some((link) => link.midiName))
}

/** One look at every cable that names a MIDI port, on this device's ports and the Host's last answer. */
export function observeMidiCables(deviceInfo: Parameters<typeof midiPresence>[0]['deviceInfo'], ownMidiOutputs: readonly string[] | null, now: number): void {
  const { equipment, setups, front } = useStageMapStore.getState()
  const hostApp = hostTargetOf(currentTargetWorld())
  for (const setup of setups) {
    for (const [linkId, present] of midiPresence({ equipment, setup, deviceInfo, now, ownDeviceId: getDeviceId(), ownMidiOutputs, front, hostApp })) tracker.observe(linkId, present, now)
  }
}

/** Mounted once in App.tsx. */
export function useFlapWatch(workspaceId: string): void {
  useEffect(() => {
    if (!workspaceId) return
    let stopped = false
    let own: readonly string[] | null = null
    let last: Awaited<ReturnType<typeof fetchDeviceInfo>> = null
    const look = () => {
      if (last && hasMidiCables()) observeMidiCables(last, own, getHostTime())
    }
    const readOwn = () =>
      void knownMidiOutputNames().then((names) => {
        if (stopped) return
        own = names
        look()
      })
    const poll = async () => {
      if (!hasMidiCables()) return
      const info = await fetchDeviceInfo(workspaceId)
      if (stopped || !info) return
      last = info
      look()
    }
    readOwn()
    const stopWatching = watchMidiPorts(readOwn)
    void poll()
    const timer = setInterval(() => void poll(), POLL_MS)
    return () => {
      stopped = true
      stopWatching()
      clearInterval(timer)
    }
  }, [workspaceId])
}
