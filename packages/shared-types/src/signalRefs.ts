/**
 * Where a signal (a virtual port = a Logical Device, docs/31 §7a) is referenced in the band's data,
 * and rewriting those references to another signal - "delete with rewrite" (#740, step A3a).
 *
 * The references are the same two fields wherever they sit: `targetLogicalDeviceId` (song cues,
 * actions of keys, switches, MIDI/OSC controller rules and trigger buttons, Rig-Check cues) and
 * `virtualPortId` (matrix points of the stage map, in setups and in equipment defaults). The
 * helpers walk any stored document, so a new place that uses these fields is covered without a
 * special case. `logicalDeviceId` is deliberately not a reference: it names the document's own
 * device (a controller's rules, a device's own port) - those go with the device.
 */
export const SIGNAL_REF_KEYS: readonly string[] = ['targetLogicalDeviceId', 'virtualPortId']

/** How often `value` (any document) references the signal `id`. */
export function countSignalRefs(value: unknown, id: string): number {
  if (Array.isArray(value)) return value.reduce<number>((sum, item) => sum + countSignalRefs(item, id), 0)
  if (value === null || typeof value !== 'object') return 0
  let count = 0
  for (const [key, child] of Object.entries(value)) {
    if (SIGNAL_REF_KEYS.includes(key) && child === id) count += 1
    else count += countSignalRefs(child, id)
  }
  return count
}

/** `value` with every reference to `from` pointing to `to` instead. Returns the same object when
 * nothing references `from`, so callers save only what changed. */
export function rewriteSignalRefs<T>(value: T, from: string, to: string): T {
  if (Array.isArray(value)) {
    let changed = false
    const next = value.map((item: unknown) => {
      const rewritten = rewriteSignalRefs(item, from, to)
      if (rewritten !== item) changed = true
      return rewritten
    })
    return (changed ? next : value) as T
  }
  if (value === null || typeof value !== 'object') return value
  let changed = false
  const next: Record<string, unknown> = {}
  for (const [key, child] of Object.entries(value)) {
    const rewritten = SIGNAL_REF_KEYS.includes(key) && child === from ? to : rewriteSignalRefs(child, from, to)
    if (rewritten !== child) changed = true
    next[key] = rewritten
  }
  return (changed ? next : value) as T
}
