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

/*
 * Deleting a signal together with its uses ("Verwendungen mit löschen", #740 A3a). One rule
 * everywhere: the smallest piece that names the signal goes, and what is left without anything to
 * do goes too - except a trigger button, which stays on its dashboard without an action, so the
 * stage layout does not move under the musicians' hands (core principle 2).
 *
 * - a song cue, a Rig-Check command, a matrix point (crosspoint) naming it: removed
 * - a step of a Folge naming it: removed; a Folge left without steps counts as gone
 * - a trigger (key, MIDI/OSC controller button, switch): its release action is optional, so a gone
 *   release becomes "none" and the trigger stays; a gone press/on/off leaves the trigger half a
 *   thing - the whole trigger is removed. A trigger pointing to a removed switch is removed too.
 * - a trigger button: as a trigger, but "removed" means it keeps its place with no action.
 *
 * The helpers walk the action shapes structurally (`kind`, `steps`, `press`/`release`, `on`/`off`,
 * `switchId`), the same way the rewrite above walks the reference fields.
 */

type ActionShape = { kind: string; targetLogicalDeviceId?: string; type?: string; steps?: { action: ActionShape }[] }

/** Which of the signal's commands go, by their type (`ShowCue.type`, a device action's `type`) -
 * all of them when absent ("Verwendungen mit löschen"), only those the user chose "Löschen" for when
 * the signal's uses move to another add-on (`signalTransform.ts`). */
export type CommandFilter = (type: string) => boolean
const goes = (target: string | undefined, type: string | undefined, id: string, only?: CommandFilter) => target === id && (!only || only(type ?? ''))
type BehaviorShape =
  | { kind: 'momentary'; press: ActionShape; release: { kind: string; action?: ActionShape } }
  | { kind: 'latching'; on: ActionShape; off: ActionShape }
  | { kind: 'switch'; switchId: string }

/** An action without the signal `id`: a device command to it is gone (null); a Folge loses those
 * steps (`dropped` counts them) and is gone when none is left. Otherwise the same object. */
export function actionWithoutSignal<A>(action: A, id: string, only?: CommandFilter): { action: A | null; dropped: number } {
  const a = action as ActionShape
  if (a.kind === 'device') return goes(a.targetLogicalDeviceId, a.type, id, only) ? { action: null, dropped: 0 } : { action, dropped: 0 }
  if (a.kind !== 'steps' || !a.steps) return { action, dropped: 0 }
  let dropped = 0
  let changed = false
  const steps: { action: ActionShape }[] = []
  for (const step of a.steps) {
    const inner = actionWithoutSignal(step.action, id, only)
    dropped += inner.dropped
    if (inner.action === null) {
      dropped += 1
      changed = true
    } else if (inner.action !== step.action) {
      steps.push({ ...step, action: inner.action })
      changed = true
    } else steps.push(step)
  }
  if (steps.length === 0) return { action: null, dropped: 0 }
  return { action: (changed ? { ...a, steps } : action) as A, dropped }
}

/** A trigger's behaviour without the signal `id` (rules above). `behavior` null: the trigger has
 * nothing left to do. `dropped`: parts removed from a trigger that stays (a release, Folge steps).
 * `goneSwitches`: switches removed in the same go - a trigger pointing to one is gone too. */
export function behaviorWithoutSignal<B>(behavior: B, id: string, goneSwitches: ReadonlySet<string> = new Set(), only?: CommandFilter): { behavior: B | null; dropped: number } {
  const b = behavior as BehaviorShape
  if (b.kind === 'switch') return goneSwitches.has(b.switchId) ? { behavior: null, dropped: 0 } : { behavior, dropped: 0 }
  if (b.kind === 'latching') {
    const on = actionWithoutSignal(b.on, id, only)
    const off = actionWithoutSignal(b.off, id, only)
    if (on.action === null || off.action === null) return { behavior: null, dropped: 0 }
    if (on.action === b.on && off.action === b.off) return { behavior, dropped: 0 }
    return { behavior: { ...b, on: on.action, off: off.action } as B, dropped: on.dropped + off.dropped }
  }
  if (b.kind !== 'momentary') return { behavior, dropped: 0 }
  const press = actionWithoutSignal(b.press, id, only)
  if (press.action === null) return { behavior: null, dropped: 0 }
  let release = b.release
  let dropped = press.dropped
  if (release.action) {
    const after = actionWithoutSignal(release.action, id, only)
    if (after.action === null) {
      release = { kind: 'none' }
      dropped += 1
    } else if (after.action !== release.action) {
      release = { ...release, action: after.action }
      dropped += after.dropped
    }
  }
  if (press.action === b.press && release === b.release) return { behavior, dropped: 0 }
  return { behavior: { ...b, press: press.action, release } as B, dropped }
}

/** Cues (song cues, Rig-Check commands) without those aimed at `id`. Same array when none is. */
export function cuesWithoutSignal<C extends { targetLogicalDeviceId: string; type: string }>(cues: readonly C[], id: string, only?: CommandFilter): readonly C[] {
  const gone = (c: C) => goes(c.targetLogicalDeviceId, c.type, id, only)
  return cues.some(gone) ? cues.filter((c) => !gone(c)) : cues
}

type PointShape = { kind: string; virtualPortId?: string }
const namesSignal = (point: PointShape, id: string) => point.kind === 'virtual' && point.virtualPortId === id

/** Matrix points (crosspoints) without those that start or end at the signal `id`. Same array when none does. */
export function crosspointsWithoutSignal<P extends { from: PointShape; to: PointShape }>(points: readonly P[], id: string): readonly P[] {
  const keep = (p: P) => !namesSignal(p.from, id) && !namesSignal(p.to, id)
  return points.every(keep) ? points : points.filter(keep)
}

/** A trigger button's config without the signal `id`: the earlier form's device field and the
 * action. `cleared`: the button had something to do and now has nothing (it stays, without an action). */
export function triggerConfigWithoutSignal<C extends Record<string, unknown>>(
  config: C,
  id: string,
  goneSwitches: ReadonlySet<string> = new Set(),
  only?: CommandFilter,
): { config: C; cleared: boolean; dropped: number } {
  const next: Record<string, unknown> = { ...config }
  let changed = false
  let cleared = false
  let dropped = 0
  if (config.action !== undefined && config.action !== null) {
    const after = behaviorWithoutSignal(config.action, id, goneSwitches, only)
    if (after.behavior === null) {
      delete next.action
      delete next.targetLogicalDeviceId
      changed = cleared = true
    } else if (after.behavior !== config.action) {
      next.action = after.behavior
      dropped = after.dropped
      changed = true
    }
  }
  const legacyType = typeof next.commandType === 'string' ? next.commandType : undefined
  if (next.action === undefined && goes(next.targetLogicalDeviceId as string | undefined, legacyType, id, only)) {
    // The earlier form: the device field alone is the button's whole action.
    cleared = true
    delete next.targetLogicalDeviceId
    changed = true
  } else if (next.action !== undefined && !only && next.targetLogicalDeviceId === id) {
    // A leftover of the earlier form beside an action: unused, but it would still name the signal.
    delete next.targetLogicalDeviceId
    changed = true
  }
  return { config: (changed ? next : config) as C, cleared, dropped }
}
