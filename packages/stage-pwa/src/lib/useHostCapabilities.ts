import { useEffect, useState } from 'react'
import type { HostCapabilities } from 'shared-types'
import { fetchHostCapabilities } from './fetchHostCapabilities'
import { hostJobOf } from './platformFeatures'

/**
 * The host's capabilities for a screen (#769): asked when the screen opens; `'loading'` until the answer, null without one. Every screen
 * that says what runs on the host asks the same way.
 */
export function useHostCapabilities(): HostCapabilities | null | 'loading' {
  const [caps, setCaps] = useState<HostCapabilities | null | 'loading'>('loading')
  useEffect(() => {
    let alive = true
    void fetchHostCapabilities().then((c) => alive && setCaps(c))
    return () => {
      alive = false
    }
  }, [])
  return caps
}

/** What the host says about this add-on or platform feature - null when it has no work for a host, or the host did not say. */
export function hostEntry(plugin: { id: string; runtime: string }, caps: HostCapabilities | null | 'loading'): HostCapabilities['plugins'][number] | null {
  if (plugin.runtime === 'device' || caps === null || caps === 'loading') return null
  // A platform feature with work on the host (OSC input) is a job of the host, an add-on one of its plugins.
  const job = hostJobOf(plugin.id)
  return (job ? caps.jobs.find((j) => j.id === job) : caps.plugins.find((p) => p.id === plugin.id)) ?? null
}

/** What the host lacks to run this add-on or platform feature - null when it runs there, it has no work for a host, or the host did not say. */
export function hostLacks(plugin: { id: string; runtime: string }, caps: HostCapabilities | null | 'loading'): string | null {
  const entry = hostEntry(plugin, caps)
  return entry && !entry.available ? (entry.needs ?? '?') : null
}

/** A tablet host runs it in the app itself - there is no heartbeat of a separate plugin process to wait for (#769). */
export function runsInTabletHost(plugin: { id: string; runtime: string }, caps: HostCapabilities | null | 'loading'): boolean {
  return caps !== null && caps !== 'loading' && caps.kind === 'android' && hostEntry(plugin, caps)?.available === true
}
