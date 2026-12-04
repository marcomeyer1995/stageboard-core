import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { extname, join } from 'node:path'
import { runStemSeparation, stemsAvailable } from '../stems/stemSeparation.js'
import { resolveYtDlpExecutable, runYtDlpExtract, runYtDlpSearch, YtDlpFailure } from '../ytDlp.js'
import { BrowserError, createBrowserReader, resolveChromeExecutable } from './browserHelper.js'
import { PiperSpeech, runPiperProgram, speechConfigFromEnv } from '../speech/piperSpeech.js'
import { createYtDlpUpdater, realExec, ytDlpStateFile, type YtDlpUpdater } from '../ytDlpUpdater.js'

/**
 * The helper programs a Node device has (#964, docs/32 §10): the things an add-on cannot do itself and asks StageBoard to run. A helper is a
 * program with the line protocol (`PROGRESS`, `RESULT`), started **by StageBoard** in a work folder of its own, never by the add-on; an add-on may
 * ask only for a helper its manifest declared. Everything here is the device's - on Android the same names are separate helper apps.
 */
export interface HelperOutput {
  result: unknown
  files: { name: string; bytes: Uint8Array }[]
}

export type HelperRun = (args: string[], onProgress: (fraction: number) => void, files: { name: string; bytes: Uint8Array }[]) => Promise<HelperOutput>

/** A work folder for one run, removed after it - whatever the helper left in it is read before. */
async function inWorkFolder<T>(prefix: string, run: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  try {
    return await run(dir)
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}

/**
 * `yt-dlp download <url>` or `yt-dlp search <query>` (the device's yt-dlp; the add-on picks the subcommand, never a flag - an add-on that could pass its
 * own arguments could make yt-dlp run any program). `download`: yt-dlp's own best audio of one video, the file comes back with its extension. `search`:
 * the hits as `{id, title, channel, durationSec, url}`. A failure the person should be told about (too large, no audio, timed out) comes back as
 * `result.error` with a code and parameters; the add-on that asked says it in words.
 */
/** yt-dlp calls running now: the updater never replaces the binary under one (#988). */
let ytDlpRuns = 0
let updater: YtDlpUpdater | null = null

/**
 * The yt-dlp helper keeps its program current by itself (#988; maintainer, 2026-11-28: with the helper, so the core knows nothing of yt-dlp). Started
 * by the Node shell once it has a logger; a device without yt-dlp has nothing to update.
 */
export function startYtDlpUpdates(log: Parameters<typeof createYtDlpUpdater>[0]['log']): YtDlpUpdater {
  updater ??= createYtDlpUpdater({
    binary: () => (exists(resolveYtDlpExecutable, true) ? resolveYtDlpExecutable() : null),
    stateFile: ytDlpStateFile(),
    exec: realExec,
    now: () => new Date(),
    busy: () => ytDlpRuns > 0,
    log,
  })
  updater.start()
  return updater
}

const ytDlp: HelperRun = async (args, onProgress) => {
  ytDlpRuns++
  try {
    if (args[0] === 'search') {
      const query = args[1]
      if (!query || query.length > 200) throw new Error('The yt-dlp helper needs a search text of 1-200 characters')
      return { result: { hits: await runYtDlpSearch(query) }, files: [] }
    }
    const url = args[0] === 'download' ? args[1] : undefined
    if (!url || !/^https?:\/\//.test(url)) throw new Error('The yt-dlp helper downloads one http(s) link: yt-dlp download <url>')
    return await inWorkFolder('stageboard-yt-', async (dir) => {
      const { filePath } = await runYtDlpExtract(url, join(dir, 'track.%(ext)s'), onProgress)
      const ext = extname(filePath).replace(/^\./, '')
      return { result: { ext }, files: [{ name: `track.${ext}`, bytes: new Uint8Array(await readFile(filePath)) }] }
    })
  } catch (err) {
    if (err instanceof YtDlpFailure) return { result: { error: { code: err.code, params: err.params } }, files: [] }
    // A failure the way an outdated yt-dlp fails starts a check at once (after this run has ended, so the binary is free).
    const said = err instanceof Error ? err.message : String(err)
    queueMicrotask(() => void updater?.downloadFailed(said))
    throw err
  } finally {
    ytDlpRuns--
  }
}

/** `stems <model> [--split-guitar]` with the audio as the file `input`: Demucs through the stems script; one file per stem. */
const stems: HelperRun = (args, onProgress, files) => {
  const input = files.find((f) => f.name === 'input')
  const model = args[0] === 'extended' ? 'extended' : 'standard'
  if (!input) return Promise.reject(new Error('The stems helper needs the audio as the file "input"'))
  return inWorkFolder('stageboard-stems-', async (dir) => {
    await writeFile(join(dir, 'input'), input.bytes)
    const done = await runStemSeparation(join(dir, 'input'), dir, { model, splitGuitar: args.includes('--split-guitar') }, onProgress)
    const out = await Promise.all(done.map(async (file) => ({ name: `${file.key}${file.path.endsWith('.opus') ? '.opus' : '.webm'}`, bytes: new Uint8Array(await readFile(file.path)) })))
    return { result: { stems: done.map((file) => ({ key: file.key, opus: file.path.endsWith('.opus') })) }, files: out }
  })
}

/**
 * `piper <voice key or ""> <pace>` with the text as the file `input`: Piper's raw WAV for it. The helper finds the voice's model file itself - the
 * add-on never sees a path. Piper not installed, or a voice that is not, is an error with the words the app translates.
 */
const piper: HelperRun = async (args, _onProgress, files) => {
  const text = files.find((f) => f.name === 'input')
  if (!text) throw new Error('The piper helper needs the text as the file "input"')
  const { hostSpeech } = await import('../speech/hostSpeech.js')
  const voice = args[0] || undefined
  const model = hostSpeech.voiceModel(voice)
  if (!hostSpeech.piperInstalled() || !model) throw new Error(`Piper or the voice ${hostSpeech.voiceName(voice)} is not installed`)
  const pace = Number(args[1]) || 1
  return inWorkFolder('stageboard-piper-', async (dir) => {
    const out = join(dir, 'clip.wav')
    await runPiperProgram(model, pace, new TextDecoder().decode(text.bytes), out)
    return { result: {}, files: [{ name: 'clip.wav', bytes: new Uint8Array(await readFile(out)) }] }
  })
}

/**
 * `ug-page <url>`: Ultimate Guitar's page in a real Chrome, as `{hasData, title, data}` (addons/browserHelper.ts). One Chrome is
 * kept for the device's lifetime. A failure the musician can act on (no Chrome, timeout, UG unreachable) comes back as `result.error` with a code and parameters;
 * the add-on that asked puts it into words - the device knows no add-on's texts.
 */
let ugReader: ReturnType<typeof createBrowserReader> | null = null
const ugPage: HelperRun = async (args) => {
  const url = args[0]
  if (!url || !/^https:\/\/(www\.|tabs\.)?ultimate-guitar\.com\//.test(url)) throw new Error('The ug-page helper opens only ultimate-guitar.com')
  ugReader ??= createBrowserReader()
  try {
    return { result: await ugReader.read(url), files: [] }
  } catch (err) {
    if (err instanceof BrowserError) return { result: { error: { code: err.code, params: err.params } }, files: [] }
    throw err
  }
}

export const HELPERS: Record<string, HelperRun> = { 'yt-dlp': ytDlp, stems, piper, 'ug-page': ugPage }

/** What this device lacks to run a helper - the name of the missing program, or null when it has it. Asked, never assumed. */
const exists = (find: () => string, mustExist = false): boolean => {
  try {
    const path = find()
    return !mustExist || existsSync(path)
  } catch {
    return false
  }
}
export const HELPER_MISSING: Record<string, () => string | null> = {
  'yt-dlp': () => (exists(resolveYtDlpExecutable, true) ? null : 'yt-dlp'),
  stems: () => (stemsAvailable() ? null : 'demucs'),
  piper: () => (new PiperSpeech(speechConfigFromEnv(), () => Promise.reject(new Error('probe'))).available() ? null : 'piper'),
  'ug-page': () => (exists(resolveChromeExecutable) ? null : 'chrome'),
}

/** What a helper says about itself for "Testen" (its program's version and upkeep), or null. */
export const HELPER_STATUS: Record<string, () => string | null> = {
  'yt-dlp': () => updater?.statusLine() ?? null,
}

/** The status lines of an add-on's helpers on this device. */
export const addonHelperStatus = (helpers: readonly string[]): string[] => helpers.flatMap((helper) => HELPER_STATUS[helper]?.() ?? [])

/** The first program an add-on's helpers lack on this device, or null. */
export const addonMissingTool = (helpers: readonly string[]): string | null => {
  for (const helper of helpers) {
    const missing = HELPER_MISSING[helper]?.()
    if (missing) return missing
  }
  return null
}

/** The `runHelper` a sandbox gets: only what its manifest declared, and only what this device has. */
export function helperRunnerFor(declared: readonly string[]): (helper: string, args: string[], onProgress: (f: number) => void, files: { name: string; bytes: Uint8Array }[]) => Promise<HelperOutput> {
  return (helper, args, onProgress, files) => {
    const run = declared.includes(helper) ? HELPERS[helper] : undefined
    if (!run) return Promise.reject(new Error(`No helper "${helper}"`))
    return run(args, onProgress, files)
  }
}
