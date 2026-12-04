import type { AddonWorkerLike } from 'shared-types'
import { guardedSource } from './workerGuard'

export type WorkerFactory = (code: string, name: string) => AddonWorkerLike

/** A real Worker from an add-on's script - a classic worker script, no imports. The network APIs of a Worker are removed before the add-on's own code
 * runs (workerGuard.ts, docs/32 §6). */
export const browserWorker: WorkerFactory = (code, name) => {
  const url = URL.createObjectURL(new Blob([guardedSource(code)], { type: 'text/javascript' }))
  const worker = new Worker(url, { name })
  URL.revokeObjectURL(url)
  return worker as unknown as AddonWorkerLike
}
