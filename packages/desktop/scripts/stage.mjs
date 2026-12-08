// Puts together what the desktop package ships (#780). STAGEBOARD_DESKTOP_VERSION sets the version (1.<commit count>.0 on a host, like the
// Android app's code), which the updater compares. the repository's layout in miniature - packages/desktop, packages/node-host,
// packages/stage-pwa/dist and addons/ - so node-host finds its scripts, the built-in add-ons and the app at the same relative paths as in
// the repository, plus the production node_modules. electron-builder packs build/app afterwards.
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const desktop = fileURLToPath(new URL('..', import.meta.url))
const repo = join(desktop, '..', '..')
const out = join(desktop, 'build', 'app')
const json = (file) => JSON.parse(readFileSync(file, 'utf8'))
const notTest = (src) => !/\.test\.(js|d\.ts|js\.map)$/.test(src)

for (const needed of ['packages/desktop/dist', 'packages/node-host/dist', 'packages/sync-host/dist', 'packages/shared-types/dist', 'packages/stage-pwa/dist']) {
  if (!existsSync(join(repo, needed))) throw new Error(`${needed} is missing - build it first`)
}

rmSync(out, { recursive: true, force: true })
mkdirSync(out, { recursive: true })
const copy = (from, to = from, filter = notTest) => cpSync(join(repo, from), join(out, to), { recursive: true, filter })
copy('packages/desktop/dist')
copy('packages/desktop/icon.png')
copy('packages/node-host/dist')
copy('packages/node-host/scripts')
copy('packages/node-host/package.json')
copy('packages/stage-pwa/dist', undefined, () => true)
copy('addons', undefined, () => true)

// The packages' runtime dependencies, at the versions the repository has installed. Workspace packages and build/test tools stay out.
const own = new Set(['desktop', 'node-host', 'sync-host', 'shared-types'])
const tool = (name) => name.startsWith('@types/') || name.startsWith('@vitest/') || ['typescript', 'vitest', 'tsx', 'electron', 'electron-builder'].includes(name)
const dependencies = {}
for (const pkg of ['desktop', 'node-host', 'sync-host', 'shared-types']) {
  const manifest = json(join(repo, 'packages', pkg, 'package.json'))
  for (const name of Object.keys({ ...manifest.dependencies, ...manifest.devDependencies })) {
    if (own.has(name) || tool(name)) continue
    dependencies[name] = json(join(repo, 'node_modules', name, 'package.json')).version
  }
}
const desktopManifest = json(join(desktop, 'package.json'))
// One leveldown for everything: PouchDB's adapter also loads `level`, whose leveldown 5 has no build for Apple silicon (or Windows on
// Arm) and crashes the host on loading. `level` serves only PouchDB's migration from its oldest format, which no StageBoard data has.
const overrides = { leveldown: json(join(repo, 'node_modules', 'leveldown', 'package.json')).version }
const writeManifest = () =>
  writeFileSync(
    join(out, 'package.json'),
    JSON.stringify(
      { name: 'stageboard', productName: 'StageBoard', version: process.env.STAGEBOARD_DESKTOP_VERSION ?? desktopManifest.version, description: desktopManifest.description, author: 'StageBoard', homepage: 'https://github.com/marcomeyer1995/stageboard-core', desktopName: 'stageboard.desktop', type: 'module', main: 'packages/desktop/dist/main.js', dependencies, overrides },
      null,
      2,
    ),
  )
writeManifest()
// Native modules bring prebuilt binaries for Node's stable ABI (N-API), so nothing is compiled here.
// npm is a .cmd on Windows, which Node starts only through a shell.
execFileSync('npm', ['install', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund', '--no-package-lock'], { cwd: out, stdio: 'inherit', shell: process.platform === 'win32' })
for (const pkg of ['shared-types', 'sync-host']) {
  copy(`packages/${pkg}/dist`, `node_modules/${pkg}/dist`)
  copy(`packages/${pkg}/package.json`, `node_modules/${pkg}/package.json`)
  // Named as a dependency once it is in place - electron-builder ships only what package.json names.
  dependencies[pkg] = json(join(repo, 'packages', pkg, 'package.json')).version
}
writeManifest()
console.log(`staged ${out}`)
