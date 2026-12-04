import { create } from 'zustand'
import { PROTOCOL_VERSION, versionFit, type VersionFit } from 'shared-types'

/**
 * How this app fits the host it talks to (docs/33 §5, #889) - from the host's `/time` answer, which every device asks for its clock.
 * `playerTooOld`: the status bar says "update the app"; `hostOlder`: works, the settings say what stays off. `ok` until a host has answered.
 */
interface HostVersionState {
  fit: VersionFit
  /** The host's protocol as it said it (undefined: not yet, or a host built before #889). */
  hostProtocol: number | undefined
  observe: (host: { protocol?: number | undefined; minPlayerProtocol?: number | undefined }) => void
}

export const useHostVersionStore = create<HostVersionState>((set) => ({
  fit: 'ok',
  hostProtocol: undefined,
  observe: (host) =>
    set((state) => {
      const fit = versionFit(PROTOCOL_VERSION, host)
      return fit === state.fit && host.protocol === state.hostProtocol ? state : { fit, hostProtocol: host.protocol }
    }),
}))

/** Whether the host has a feature that came with this protocol - for features a newer app offers only when the host has them. */
export const hostHasProtocol = (protocol: number): boolean => (useHostVersionStore.getState().hostProtocol ?? 1) >= protocol
