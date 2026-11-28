import { execFile } from 'node:child_process'
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

/**
 * Keeps this machine's yt-dlp current by itself (#988; maintainer, 2026-11-28: stable channel only, with the helper - the core knows nothing of
 * yt-dlp - and the same rule on Linux, Windows and Mac). YouTube changes its site often and an old yt-dlp then stops working without a warning;
 * nobody notices until a band member imports a song.
 *
 * - A check at most once a week (at start when the last one is older, and on a timer), and at once - at most once an hour - when a download failed
 *   the way an outdated yt-dlp fails.
 * - Never while yt-dlp runs (a download or a search).
 * - The standalone binary updates itself (`--update-to stable`). The previous binary is kept next to it (`<binary>.previous`); if the new one fails
 *   a short smoke test (`--version`, a search for one hit), the previous one is put back.
 * - Every check is logged as JSON; the version and the last check are in the helper's status line, which the add-on's "Testen" shows.
 */
export interface YtDlpUpdaterState {
  version: string | null
  /** The last check that reached the update server (ISO). */
  lastCheckAt: string | null
  /** The last attempt, reached or not (ISO). */
  lastAttemptAt: string | null
  lastResult: 'up-to-date' | 'updated' | 'rolled-back' | 'failed' | 'not-self-updating' | null
  lastError: string | null
}

export interface ExecResult {
  code: number
  stdout: string
  stderr: string
}

export interface YtDlpUpdaterDeps {
  binary: () => string | null
  stateFile: string
  exec: (file: string, args: string[], timeoutMs: number) => Promise<ExecResult>
  now: () => Date
  /** Whether yt-dlp runs right now (a download or a search): no update then. */
  busy: () => boolean
  log: { info: (obj: object, msg: string) => void; error: (obj: object, msg: string) => void }
  copyFile?: (from: string, to: string) => void
}

const WEEK_MS = 7 * 24 * 60 * 60 * 1000
const RETRY_MS = 6 * 60 * 60 * 1000
const SUSPECT_MIN_GAP_MS = 60 * 60 * 1000
const EMPTY: YtDlpUpdaterState = { version: null, lastCheckAt: null, lastAttemptAt: null, lastResult: null, lastError: null }

/** The way an outdated yt-dlp fails: every format refused, YouTube's bot check, the signature/n challenge it can no longer solve. */
export const OUTDATED_SIGNATURE = /HTTP Error 403|Sign in to confirm|nsig|n challenge|Requested format is not available|Precondition check failed|Unable to extract|Failed to extract any player response/i

const lastLine = (text: string): string => text.trim().split('\n').pop()?.slice(0, 300) ?? ''

export function createYtDlpUpdater(deps: YtDlpUpdaterDeps) {
  const copy = deps.copyFile ?? ((from: string, to: string) => (copyFileSync(from, to), chmodSync(to, statSync(from).mode)))
  let state: YtDlpUpdaterState = { ...EMPTY }
  try {
    if (existsSync(deps.stateFile)) state = { ...EMPTY, ...(JSON.parse(readFileSync(deps.stateFile, 'utf8')) as Partial<YtDlpUpdaterState>) }
  } catch (err) {
    deps.log.error({ err: String(err), file: deps.stateFile }, 'yt-dlp update state unreadable - starting fresh')
  }
  let running: Promise<YtDlpUpdaterState> | null = null
  let lastSuspectAt = 0
  let timer: ReturnType<typeof setInterval> | null = null

  const save = (patch: Partial<YtDlpUpdaterState>) => {
    state = { ...state, ...patch }
    try {
      mkdirSync(dirname(deps.stateFile), { recursive: true })
      writeFileSync(deps.stateFile, JSON.stringify(state, null, 2))
    } catch (err) {
      deps.log.error({ err: String(err) }, 'yt-dlp update state not written')
    }
  }

  const versionOf = async (binary: string): Promise<string | null> => {
    const r = await deps.exec(binary, ['--version'], 30_000)
    return r.code === 0 ? r.stdout.trim().split('\n')[0] || null : null
  }

  /** The new binary works: it says its version, and a search finds one hit. */
  const smokeTest = async (binary: string): Promise<string | null> => {
    if (!(await versionOf(binary))) return '--version failed'
    const r = await deps.exec(binary, ['--flat-playlist', '-J', '--js-runtimes', `node:${process.execPath}`, '--', 'ytsearch1:stageboard test'], 60_000)
    if (r.code !== 0) return `search failed: ${lastLine(r.stderr)}`
    try {
      return ((JSON.parse(r.stdout) as { entries?: unknown[] }).entries?.length ?? 0) > 0 ? null : 'search found nothing'
    } catch {
      return 'search answer unreadable'
    }
  }

  async function check(reason: string): Promise<YtDlpUpdaterState> {
    const binary = deps.binary()
    if (!binary) return state
    const at = deps.now().toISOString()
    const before = await versionOf(binary)
    save({ lastAttemptAt: at, version: before })
    const previous = `${binary}.previous`
    try {
      copy(binary, previous)
    } catch (err) {
      save({ lastResult: 'failed', lastError: `could not keep the previous binary: ${String(err)}` })
      deps.log.error({ reason, err: String(err) }, 'yt-dlp update skipped')
      return state
    }
    const update = await deps.exec(binary, ['--update-to', 'stable'], 5 * 60_000)
    const said = `${update.stdout}\n${update.stderr}`
    if (/pip|package manager|cannot be updated|not supported/i.test(said) && update.code !== 0) {
      save({ lastCheckAt: at, lastResult: 'not-self-updating', lastError: lastLine(said) })
      deps.log.error({ reason, version: before, said: lastLine(said) }, 'yt-dlp cannot update itself (not the standalone binary)')
      return state
    }
    if (update.code !== 0) {
      // Offline or the release server unreachable: try again in a few hours, the old binary stays.
      save({ lastResult: 'failed', lastError: lastLine(said) })
      deps.log.error({ reason, version: before, said: lastLine(said) }, 'yt-dlp update check failed')
      return state
    }
    const after = await versionOf(binary)
    if (after && after === before) {
      save({ lastCheckAt: at, lastResult: 'up-to-date', lastError: null, version: after })
      deps.log.info({ reason, version: after }, 'yt-dlp is up to date')
      return state
    }
    const broken = await smokeTest(binary)
    if (broken) {
      copy(previous, binary)
      save({ lastCheckAt: at, lastResult: 'rolled-back', lastError: broken, version: await versionOf(binary) })
      deps.log.error({ reason, from: before, to: after, error: broken }, 'yt-dlp update broke - previous version restored')
      return state
    }
    save({ lastCheckAt: at, lastResult: 'updated', lastError: null, version: after })
    deps.log.info({ reason, from: before, to: after }, 'yt-dlp updated')
    return state
  }

  /** One check at a time, never while yt-dlp runs. */
  function run(reason: string): Promise<YtDlpUpdaterState> {
    if (running) return running
    if (deps.busy()) return Promise.resolve(state)
    running = check(reason).finally(() => (running = null))
    return running
  }

  const ageOf = (iso: string | null) => (iso ? deps.now().getTime() - new Date(iso).getTime() : Infinity)

  return {
    status: (): YtDlpUpdaterState => ({ ...state }),
    /** The helper's status line for "Testen": the version and when it was last checked. */
    statusLine(): string | null {
      if (!state.version && !state.lastCheckAt) return null
      const checked = state.lastCheckAt ? state.lastCheckAt.slice(0, 10) : '-'
      return `yt-dlp ${state.version ?? '?'} (checked ${checked}${state.lastResult === 'rolled-back' ? ', last update rolled back' : ''})`
    },
    /** Checks when a week has passed since the last check that reached the server (failed attempts are retried after a few hours). */
    async tick(): Promise<void> {
      if (ageOf(state.lastCheckAt) < WEEK_MS) return
      if (ageOf(state.lastAttemptAt) < RETRY_MS) return
      await run('weekly')
    },
    /** A download failed: when it failed the way an outdated yt-dlp fails, check now (at most once an hour). */
    async downloadFailed(output: string): Promise<void> {
      if (!OUTDATED_SIGNATURE.test(output)) return
      if (deps.now().getTime() - lastSuspectAt < SUSPECT_MIN_GAP_MS) return
      lastSuspectAt = deps.now().getTime()
      await run('download failed like an outdated yt-dlp')
    },
    check: run,
    start(intervalMs = 60 * 60 * 1000) {
      void this.tick().catch((err: unknown) => deps.log.error({ err: String(err) }, 'yt-dlp update tick failed'))
      timer ??= setInterval(() => void this.tick().catch((err: unknown) => deps.log.error({ err: String(err) }, 'yt-dlp update tick failed')), intervalMs)
      timer.unref?.()
    },
    stop() {
      if (timer) clearInterval(timer)
      timer = null
    },
  }
}

export type YtDlpUpdater = ReturnType<typeof createYtDlpUpdater>

/** The real dependencies: state under STAGEBOARD_STATE_DIR. */
export function realExec(file: string, args: string[], timeoutMs: number): Promise<ExecResult> {
  return new Promise((resolve) => {
    execFile(file, args, { timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => {
      const code = err ? (typeof (err as { code?: unknown }).code === 'number' ? (err as unknown as { code: number }).code : 1) : 0
      resolve({ code, stdout: String(stdout), stderr: String(stderr || (err && !stderr ? err.message : '')) })
    })
  })
}

export const ytDlpStateFile = (): string => join(process.env.STAGEBOARD_STATE_DIR ?? './data', 'yt-dlp-update.json')
