import { existsSync, statSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { extname, join, normalize, sep } from 'node:path'

/**
 * The app the desktop shell brings along (#780): stage-pwa's build, served as https://localhost - the origin the Android shell has too,
 * which every host already allows. A path that names no file gets index.html (the app routes itself).
 */

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.ogg': 'audio/ogg',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.txt': 'text/plain; charset=utf-8',
  '.onnx': 'application/octet-stream',
}

/** The file for a URL path inside `root`, or index.html - never a file outside `root`. */
export function fileFor(root: string, pathname: string): string {
  const decoded = decodeURIComponent(pathname)
  const candidate = normalize(join(root, decoded))
  if ((candidate === root || candidate.startsWith(root.endsWith(sep) ? root : root + sep)) && existsSync(candidate) && statSync(candidate).isFile()) return candidate
  return join(root, 'index.html')
}

export async function serveBundled(root: string, url: string): Promise<Response> {
  const file = fileFor(root, new URL(url).pathname)
  try {
    const body = await readFile(file)
    return new Response(body, { status: 200, headers: { 'content-type': TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream', 'cache-control': 'no-cache' } })
  } catch {
    return new Response('not found', { status: 404 })
  }
}
