import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core'
import type { Helpers, PluginInstallation } from 'shared-types'
import { isNativeApp } from './native'

/**
 * Native helpers of add-ons on Android (docs/32 §10, NativeHelperPlugin.java): separate app
 * packages a band installs itself - never code loaded into StageBoard. StageBoard only talks to a
 * helper signed with a certificate the add-on trusts (`certSha256`); the helper checks StageBoard
 * in turn.
 */

export interface HelperInfo {
  package: string
  certSha256: string | null
  apiVersion: number
  versionName?: string
  versionCode?: number
}

interface NativeHelperPluginApi {
  find(options: { addonId: string }): Promise<({ installed: false } | ({ installed: true } & HelperInfo))>
  run(options: { addonId: string; certSha256: string; requestId: string; op: string; args: string; output: boolean }): Promise<{ json: string; file?: string }>
  cancel(options: { requestId: string }): Promise<void>
  release(options: { requestId: string }): Promise<void>
  install(options: { url: string; package: string; certSha256: string[]; minVersionCode: number }): Promise<void>
  addListener(event: 'helperProgress', listener: (e: { requestId: string; value: number }) => void): Promise<PluginListenerHandle>
}

const NativeHelper = registerPlugin<NativeHelperPluginApi>('NativeHelper')

/** A helper's answer as an error: `code` is a message code the device translates (docs/03). */
export class HelperError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message)
  }
}

/** The helper serving `addonId` on this device - null outside the Android app or when none is installed. */
export async function findHelper(addonId: string): Promise<HelperInfo | null> {
  if (!isNativeApp()) return null
  try {
    const found = await NativeHelper.find({ addonId })
    return found.installed ? found : null
  } catch {
    return null
  }
}

/** Whether a found helper is one this add-on trusts: signed with one of `trusted` (lowercase hex). */
export function trustedHelper(helper: HelperInfo | null, trusted: readonly string[]): helper is HelperInfo & { certSha256: string } {
  return helper !== null && helper.certSha256 !== null && trusted.includes(helper.certSha256.toLowerCase())
}

export interface HelperRun<T> {
  result: T
  /** What the helper wrote (output requested), already read and its file released. */
  file: Blob | null
}

/**
 * One request to a trusted helper. Rejects with HelperError. `signal` cancels it (the helper
 * stops, the call rejects with `helper.cancelled`).
 */
export async function runHelper<T>(
  addonId: string,
  helper: HelperInfo & { certSha256: string },
  op: string,
  args: unknown,
  options: { output?: boolean; onProgress?: (value: number) => void; signal?: AbortSignal } = {},
): Promise<HelperRun<T>> {
  const requestId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
  const listener = await NativeHelper.addListener('helperProgress', (e) => {
    if (e.requestId === requestId) options.onProgress?.(e.value)
  })
  const onAbort = () => void NativeHelper.cancel({ requestId }).catch(() => {})
  options.signal?.addEventListener('abort', onAbort)
  try {
    const answer = await NativeHelper.run({ addonId, certSha256: helper.certSha256, requestId, op, args: JSON.stringify(args), output: options.output === true }).catch((err: { code?: string; message?: string }) => {
      throw new HelperError(err.code ?? 'helper.failed', err.message ?? String(err))
    })
    let file: Blob | null = null
    if (answer.file) {
      // Read through the WebView's own file access, then the helper's file goes.
      const response = await fetch(Capacitor.convertFileSrc(answer.file))
      file = response.ok ? await response.blob() : null
      await NativeHelper.release({ requestId }).catch(() => {})
      if (!file) throw new HelperError('helper.failed', `could not read ${answer.file}`)
    }
    return { result: JSON.parse(answer.json) as T, file }
  } finally {
    options.signal?.removeEventListener('abort', onAbort)
    await listener.remove()
  }
}

/** What an add-on's Android helper looks like on this device (#764). `none`: the add-on has no Android helper, or this is no Android app. */
export type HelperState = 'none' | 'ok' | 'missing' | 'untrusted' | 'tooOld'

export function helperState(android: Helpers['android'], found: HelperInfo | null, native = isNativeApp()): HelperState {
  if (!android || !native) return 'none'
  if (!found) return 'missing'
  if (!trustedHelper(found, android.certSha256)) return 'untrusted'
  if (android.minVersionCode !== undefined && (found.versionCode ?? 0) < android.minVersionCode) return 'tooOld'
  return 'ok'
}

/** Where a device gets an add-on's helper APK (#764): from the host's copy of the add-on's release - never from the internet. Null without an APK
 * in the manifest or without a host. */
export function helperApkUrl(hostBase: string | undefined, plugin: Pick<PluginInstallation, 'id' | 'version' | 'helpers'>): string | null {
  const apk = plugin.helpers?.android?.apk
  if (!apk || !hostBase) return null
  return `${hostBase.replace(/\/$/, '')}/addons/${encodeURIComponent(plugin.id)}/${encodeURIComponent(plugin.version)}/${encodeURIComponent(apk)}`
}

/**
 * Downloads the helper's APK from the paired host, checks package, signing certificate and version against the manifest, and opens Android's
 * installer (NativeHelperPlugin.install). Rejects with HelperError: `helper.downloadFailed`, `helper.apkWrongPackage`, `helper.apkUntrusted`,
 * `helper.apkTooOld`. Resolves once the installer is open - `findHelper` tells afterwards whether the person installed it.
 */
export async function installHelper(url: string, android: NonNullable<Helpers['android']>): Promise<void> {
  await NativeHelper.install({ url, package: android.package, certSha256: [...android.certSha256], minVersionCode: android.minVersionCode ?? 0 }).catch((err: { code?: string; message?: string }) => {
    throw new HelperError(err.code ?? 'helper.downloadFailed', err.message ?? String(err))
  })
}
