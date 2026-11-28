import type { MidiInMessage } from 'shared-types'

/**
 * Messages of the MIDI controllers plugged into this host (#964), to every device of the band listening - in practice the device that drives the
 * show (it runs the rules) and one learning a button. In memory, nothing replayed: a press while nobody listens is gone, like OSC in.
 */
type Listener = (message: MidiInMessage) => void
const listeners = new Map<string, Set<Listener>>()

export function subscribe(workspaceId: string, listener: Listener): () => void {
  const set = listeners.get(workspaceId) ?? new Set<Listener>()
  set.add(listener)
  listeners.set(workspaceId, set)
  return () => {
    set.delete(listener)
    if (set.size === 0) listeners.delete(workspaceId)
  }
}

/** Sends the message to every listener of the band; returns how many got it. */
export function broadcast(workspaceId: string, message: MidiInMessage): number {
  const set = listeners.get(workspaceId)
  if (!set) return 0
  for (const listener of set) listener(message)
  return set.size
}

export function __resetForTests(): void {
  listeners.clear()
}
