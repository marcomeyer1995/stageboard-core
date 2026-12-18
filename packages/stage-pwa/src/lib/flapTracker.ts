/**
 * Flapping detection for the live layer (#1036, docs/31 §9): a MIDI port that is unplugged and
 * plugged in again over and over is "✕ unstable", even in the moments it happens to be there.
 * Pure and clock-free: the caller hands in `now` (server time, ms).
 */
export interface FlapOptions {
  /** Drops (there → gone) inside the window that make a key unstable. */
  drops: number
  /** How long a drop counts, ms - and so how long "unstable" stays after the last one. */
  windowMs: number
}

export const DEFAULT_FLAP: FlapOptions = { drops: 3, windowMs: 10 * 60_000 }

export class FlapTracker {
  private last = new Map<string, boolean>()
  private dropsAt = new Map<string, number[]>()

  constructor(private readonly options: FlapOptions = DEFAULT_FLAP) {}

  /** One look at a key: `present` true/false, null when not known (offline - says nothing, no change). */
  observe(key: string, present: boolean | null, now: number): void {
    if (present === null) return
    if (this.last.get(key) === true && !present) this.dropsAt.set(key, [...this.recent(key, now), now])
    this.last.set(key, present)
  }

  unstable(key: string, now: number): boolean {
    return this.recent(key, now).length >= this.options.drops
  }

  /** The keys that are unstable at `now`. */
  unstableKeys(now: number): Set<string> {
    return new Set([...this.dropsAt.keys()].filter((k) => this.unstable(k, now)))
  }

  /** Forget everything (tests, a different band). */
  clear(): void {
    this.last.clear()
    this.dropsAt.clear()
  }

  private recent(key: string, now: number): number[] {
    return (this.dropsAt.get(key) ?? []).filter((t) => now - t < this.options.windowMs)
  }
}
