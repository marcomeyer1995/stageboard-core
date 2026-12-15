import { getDeviceId } from '../lib/deviceId'
import { isOwnHostUrl } from '../lib/hostFollow'
import { useBandSettingsStore } from '../store/useBandSettingsStore'
import { useHostUrlStore } from '../store/useHostUrlStore'
import { useMayHostStore } from '../store/useMayHostStore'
import { hostRoleAction } from './hostRoleRule'

/** A host this device can run - the tablet's own (localHost.ts) or the desktop app's node-host (desktopHost.ts). */
export interface RoleTarget {
  running(): boolean
  start(): Promise<void>
  /** Stopped by the role: the app stays paired with itself - a founder whose owner switched "may become host" off gets its host back by
   * switching it on again (#1132). */
  stop(): Promise<void>
  /** Calls `apply` whenever the host started or stopped by itself. */
  watch(apply: () => void): void
}

/**
 * The host runs when the band's role says so (#1132, docs/39 layer 3; the rule is `hostRoleRule.ts`): the stage map names this device, or
 * it hosts the band it founded - and its owner lets it. Follows the band's host list, the "may become host" switch, the paired host and
 * the host itself from then on.
 */
export function followRole(target: RoleTarget): void {
  let applying = false
  const apply = async () => {
    if (applying) return
    applying = true
    try {
      for (;;) {
        const action = hostRoleAction({
          deviceId: getDeviceId(),
          hosts: useBandSettingsStore.getState().settings.hosts,
          mayHost: useMayHostStore.getState().mayHost,
          pairedToSelf: isOwnHostUrl(useHostUrlStore.getState().url),
          running: target.running(),
        })
        if (action === 'keep') break
        if (action === 'start') await target.start()
        else await target.stop()
        // A start that failed leaves it stopped: do not try again in a tight loop - the next change retries.
        if (action === 'start' && !target.running()) break
      }
    } catch {
      // The host stays as it is; the settings show the error, the next change tries again.
    } finally {
      applying = false
    }
  }
  void apply()
  useBandSettingsStore.subscribe((state, previous) => state.settings.hosts !== previous.settings.hosts && void apply())
  useMayHostStore.subscribe(() => void apply())
  useHostUrlStore.subscribe(() => void apply())
  target.watch(() => void apply())
}
