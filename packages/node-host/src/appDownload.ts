import { existsSync, readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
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
