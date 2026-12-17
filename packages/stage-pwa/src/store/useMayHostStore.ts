import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import { durableStateStorage } from '../lib/durableStorage'

/**
 * "This device may become host" (#1132, docs/39 §5.5): on by default. Its owner switches it off to keep the device out of the host role
 * without asking anyone: it then does not offer itself on the network as a possible host, the stage map does not offer it, and a host
 * running on it stops. Per device, never band-wide.
 */
interface MayHostState {
  mayHost: boolean
  setMayHost: (mayHost: boolean) => void
}

export const useMayHostStore = create<MayHostState>()(
  persist(
    (set) => ({
      mayHost: true,
      setMayHost: (mayHost) => set({ mayHost }),
    }),
    { name: 'stageboard-may-host', storage: createJSONStorage(() => durableStateStorage) },
  ),
)
