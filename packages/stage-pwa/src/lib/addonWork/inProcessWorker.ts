import { createLocalAddonMethods } from './localMethods'
import type { WorkWorkerLike } from './workHost'

/**
 * For tests: a work script run in-process behind the Worker's message interface - the real script, the real protocol, no browser Worker (happy-dom
 * has none). Messages go both ways in a microtask, as a Worker's would.
 */
export function inProcessWorker(code: string): WorkWorkerLike {
  const worker: WorkWorkerLike = { onmessage: null, onerror: null, terminate: () => {}, postMessage: (m: unknown) => void queueMicrotask(() => scope.onmessage?.({ data: m })) }
  const scope: { onmessage: ((e: { data: unknown }) => void) | null; postMessage: (m: unknown) => void } = { onmessage: null, postMessage: (m) => void queueMicrotask(() => worker.onmessage?.({ data: m })) }
  new Function('self', code)(scope)
  return worker
}

/** For tests: this device's add-on methods, every built-in add-on's work script run in-process. */
export const inProcessAddonMethods = () => createLocalAddonMethods({ helpersFor: async () => null, language: () => 'de', createWorker: inProcessWorker })
