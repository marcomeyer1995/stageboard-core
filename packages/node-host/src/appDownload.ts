import { existsSync, readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { appPageRoutes, type AppVersion, type HostRoute, type HostRouteResponse } from 'sync-host'

/** Where this host keeps the app build: `STAGEBOARD_APP_DIR`, else `<state dir>/app`. */
export const appDir = (): string => process.env.STAGEBOARD_APP_DIR ?? join(process.env.STAGEBOARD_STATE_DIR ?? './data', 'app')

/** The app build in `dir` (what scripts/build-android-app.sh writes), or null when none has been built yet. */
export function readAppVersion(dir: string): AppVersion | null {
  const file = join(dir, 'version.json')
  if (!existsSync(file) || !existsSync(join(dir, 'stageboard.apk'))) return null
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as AppVersion
  } catch {
    return null
  }
}

/**
 * Serves the native Android app (#348) from the Host itself - no app store, works offline at the venue: the shared `/app` page and
 * `/app/version.json` (sync-host, the same on a tablet host, #1052) and this host's `/app/stageboard.apk`, the build next to it.
 * A route table of the Node shell (#964, step 2): the same shape as the routes every host shares, so any listener can serve it.
 */
export function appRoutes(dir: string): HostRoute[] {
  const noBuild = (): HostRouteResponse => ({ status: 404, body: { status: 'error', message: 'No app build on this Host' } })
  return [
    ...appPageRoutes(() => readAppVersion(dir)),
    {
      method: 'GET',
      pattern: '/app/stageboard.apk',
      handle: async () => {
        if (!readAppVersion(dir)) return noBuild()
        return {
          status: 200,
          headers: { 'Content-Disposition': 'attachment; filename="stageboard.apk"', 'Cache-Control': 'no-cache' },
          binary: { data: new Uint8Array(await readFile(join(dir, 'stageboard.apk'))), contentType: 'application/vnd.android.package-archive' },
        }
      },
    },
  ]
}

/** The desktop app's files a host hands out (#780): the updater's feeds and the packages they name - nothing else from that folder. */
const DESKTOP_FILE = /^(latest(-linux)?\.yml|StageBoard-[A-Za-z0-9._-]+\.(AppImage|exe|blockmap))$/
const DESKTOP_TYPES: Record<string, string> = { yml: 'text/yaml; charset=utf-8', AppImage: 'application/octet-stream', exe: 'application/vnd.microsoft.portable-executable', blockmap: 'application/octet-stream' }

/**
 * The desktop app's updates from the band's host (#780, docs/33 §3): `<app dir>/desktop`, written by scripts/build-desktop-app.sh -
 * electron-builder's latest.yml (Windows) / latest-linux.yml (AppImage) and the packages. A desktop app that plays (is no host) asks its
 * paired host here, the way the Android app asks for /app/stageboard.apk.
 */
export function desktopAppRoutes(dir: string): HostRoute[] {
  return [
    {
      method: 'GET',
      pattern: '/app/desktop/:file',
      handle: async (request) => {
        const name = basename(String(request.params.file ?? ''))
        const file = join(dir, 'desktop', name)
        if (!DESKTOP_FILE.test(name) || !existsSync(file)) return { status: 404, body: { status: 'error', message: 'No such desktop app file on this Host' } }
        return {
          status: 200,
          headers: { 'Cache-Control': 'no-cache', ...(name.endsWith('.yml') ? {} : { 'Content-Disposition': `attachment; filename="${name}"` }) },
          binary: { data: new Uint8Array(await readFile(file)), contentType: DESKTOP_TYPES[name.slice(name.lastIndexOf('.') + 1)] ?? 'application/octet-stream' },
        }
      },
    },
  ]
}
