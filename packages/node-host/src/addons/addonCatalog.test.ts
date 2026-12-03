import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { buildAddonCatalog, CATALOG_TTL_MS, type CatalogDeps } from './addonCatalog.js'

const VIEW = Buffer.from('export default {}\n')
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex')
const manifest = (id: string) => ({ id, name: id.toUpperCase(), version: '1.0.0', runtime: 'device', capabilities: [], apiVersion: 1, files: [{ name: 'view.js', sha256: sha(VIEW), size: VIEW.length }], viewFile: 'view.js' })

/** A stand-in for GitHub: two lists, three add-on repositories (one named by both lists, one without a release). */
function fakeGitHub() {
  const calls: string[] = []
  const lists: Record<string, unknown> = {
    'band-a/list': { name: 'Liste A', addons: [{ repository: 'github.com/dev/mg30' }, { repository: 'https://github.com/dev/kemper' }] },
    'band-b/list': { name: 'Liste B', addons: [{ repository: 'github.com/dev/kemper' }, { repository: 'github.com/dev/gone' }] },
  }
  const fetch = async (url: string): Promise<Response> => {
    calls.push(url)
    const list = /\/repos\/([^/]+\/[^/]+)\/contents\/stageboard-addons\.json$/.exec(url)
    if (list) return lists[list[1]!] ? new Response(JSON.stringify(lists[list[1]!])) : new Response('{}', { status: 404 })
    const latest = /\/repos\/dev\/([^/]+)\/releases\/latest$/.exec(url)
    if (latest) {
      if (latest[1] === 'gone') return new Response('{}', { status: 404 })
      const m = Buffer.from(JSON.stringify(manifest(latest[1]!)))
      return new Response(JSON.stringify({ tag_name: 'v1.0.0', assets: [{ name: 'stageboard-addon.json', browser_download_url: `https://dl/${latest[1]}/m`, size: m.length }, { name: 'view.js', browser_download_url: 'https://dl/v', size: VIEW.length }] }))
    }
    const asset = /^https:\/\/dl\/([^/]+)\/m$/.exec(url)
    if (asset) return new Response(JSON.stringify(manifest(asset[1]!)))
    return new Response('', { status: 404 })
  }
  return { fetch, calls }
}

const deps = (github: ReturnType<typeof fakeGitHub>, now = () => 1_000): CatalogDeps => ({ fetch: github.fetch, apiBase: 'https://api', now, cache: { lists: new Map(), addons: new Map() } })

describe('the add-on catalogue from the band\'s lists (#1035)', () => {
  it('shows the add-ons of both lists once each, with the lists that name them and what their release offers', async () => {
    const catalog = await buildAddonCatalog(['github.com/band-a/list', 'https://github.com/band-b/list'], deps(fakeGitHub()))
    expect(catalog.lists).toEqual([
      { repository: 'https://github.com/band-a/list', name: 'Liste A', readAt: 1_000 },
      { repository: 'https://github.com/band-b/list', name: 'Liste B', readAt: 1_000 },
    ])
    expect(catalog.addons.map((a) => [a.repository, a.manifest?.id ?? a.error, a.lists.length])).toEqual([
      ['https://github.com/dev/mg30', 'mg30', 1],
      ['https://github.com/dev/kemper', 'kemper', 2],
      ['https://github.com/dev/gone', 'no-release', 1],
    ])
    expect(catalog.addons[0]?.publisher).toBe('dev')
  })

  it('says why a list could not be read, and goes on with the others', async () => {
    const catalog = await buildAddonCatalog(['github.com/nobody/nothing', 'not a repository', 'github.com/band-a/list'], deps(fakeGitHub()))
    expect(catalog.lists.map((l) => l.error ?? l.name)).toEqual(['not-a-list', 'bad-repository', 'Liste A'])
    expect(catalog.addons).toHaveLength(2)
  })

  it('asks GitHub again only after an hour (60 calls an hour without a token)', async () => {
    const github = fakeGitHub()
    let now = 1_000
    const d = deps(github, () => now)
    await buildAddonCatalog(['github.com/band-a/list'], d)
    const first = github.calls.length
    await buildAddonCatalog(['github.com/band-a/list'], d)
    expect(github.calls.length).toBe(first)
    now += CATALOG_TTL_MS
    await buildAddonCatalog(['github.com/band-a/list'], d)
    expect(github.calls.length).toBe(first * 2)
  })
})
