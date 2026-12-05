import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { downloadPage } from 'sync-host'
import { appRoutes, desktopAppRoutes } from './appDownload.js'
import { routeHost } from './test/routeHost.js'

function server(withBuild: boolean) {
  const dir = mkdtempSync(join(tmpdir(), 'app-'))
  if (withBuild) {
    writeFileSync(join(dir, 'stageboard.apk'), 'APK')
    writeFileSync(join(dir, 'version.json'), JSON.stringify({ versionCode: 420, versionName: '1.420 (abc1234)', builtAt: '2026-10-04T08:00:00Z' }))
  }
  return routeHost(appRoutes(dir))
}

describe('app download (#348)', () => {
  it('serves version, APK and a download page from the build directory', async () => {
    const app = server(true)
    expect((await app.inject('/app/version.json')).json()).toEqual({ versionCode: 420, versionName: '1.420 (abc1234)', builtAt: '2026-10-04T08:00:00Z' })
    const apk = await app.inject('/app/stageboard.apk')
    expect(apk.statusCode).toBe(200)
    expect(apk.headers['content-type']).toBe('application/vnd.android.package-archive')
    expect(apk.body).toBe('APK')
    const page = await app.inject('/app')
    expect(page.body).toContain('Version 1.420 (abc1234)')
    expect(page.body).toContain('href="/app/stageboard.apk"')
  })

  it('answers 404 / a hint while no app has been built', async () => {
    const app = server(false)
    expect((await app.inject('/app/version.json')).statusCode).toBe(404)
    expect((await app.inject('/app/stageboard.apk')).statusCode).toBe(404)
    expect((await app.inject('/app')).body).toContain('noch keine App gebaut')
  })

  it('escapes the version name', () => {
    expect(downloadPage({ versionCode: 1, versionName: '<b>x</b>', builtAt: '' })).toContain('&lt;b&gt;x&lt;/b&gt;')
  })
})

describe('desktop app updates from the host (#780)', () => {
  function desktopHost() {
    const dir = mkdtempSync(join(tmpdir(), 'app-'))
    mkdirSync(join(dir, 'desktop'))
    writeFileSync(join(dir, 'desktop', 'latest-linux.yml'), 'version: 1.900.0\n')
    writeFileSync(join(dir, 'desktop', 'StageBoard-1.900.0-x86_64.AppImage'), 'ELF')
    writeFileSync(join(dir, 'desktop', 'secret.txt'), 'no')
    writeFileSync(join(dir, 'version.json'), '{}')
    return routeHost(desktopAppRoutes(dir))
  }

  it('serves the updater feed and the packages it names', async () => {
    const app = desktopHost()
    const feed = await app.inject('/app/desktop/latest-linux.yml')
    expect(feed.statusCode).toBe(200)
    expect(feed.body).toBe('version: 1.900.0\n')
    const pkg = await app.inject('/app/desktop/StageBoard-1.900.0-x86_64.AppImage')
    expect(pkg.statusCode).toBe(200)
    expect(pkg.body).toBe('ELF')
  })

  it('hands out nothing else from the folder, and nothing outside it', async () => {
    const app = desktopHost()
    expect((await app.inject('/app/desktop/secret.txt')).statusCode).toBe(404)
    expect((await app.inject('/app/desktop/latest.yml')).statusCode).toBe(404)
    expect((await app.inject('/app/desktop/..%2Fversion.json')).statusCode).toBe(404)
  })
})
