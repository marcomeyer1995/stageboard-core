import { describe, expect, it } from 'vitest'
import { appPageRoutes, downloadPage, type AppVersion } from './appDownload.js'
import { matchHostRoute } from './routes.js'

const VERSION: AppVersion = { versionCode: 765, versionName: '1.765 (7d68b536)', builtAt: '2026-12-04T22:43:41Z' }

async function get(routes: ReturnType<typeof appPageRoutes>, path: string) {
  const hit = matchHostRoute(routes, 'GET', path)
  if (!hit) throw new Error(`no route for ${path}`)
  return hit.route.handle({ method: 'GET', path, params: hit.params, query: {} })
}

describe('the app pages every host answers the same (#348, #1052)', () => {
  it('offers the build it has: the page names the version and links the APK, version.json carries it', async () => {
    const routes = appPageRoutes(() => VERSION)
    const page = new TextDecoder().decode((await get(routes, '/app')).binary!.data)
    expect(page).toContain('1.765 (7d68b536)')
    expect(page).toContain('href="/app/stageboard.apk"')
    expect(await get(routes, '/app/version.json')).toEqual({ status: 200, body: VERSION })
  })

  it('says so when it has no build - also when the version is read asynchronously', async () => {
    const routes = appPageRoutes(async () => null)
    expect((await get(routes, '/app/version.json')).status).toBe(404)
    expect(new TextDecoder().decode((await get(routes, '/app')).binary!.data)).toContain('noch keine App')
  })

  it('escapes the version name in the page', () => {
    expect(downloadPage({ ...VERSION, versionName: '<b>x</b>' })).toContain('&lt;b&gt;x&lt;/b&gt;')
  })
})
