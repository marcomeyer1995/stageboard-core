import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { createYtDlpUpdater, OUTDATED_SIGNATURE, type ExecResult } from './ytDlpUpdater.js'

/** A yt-dlp stand-in: its version, what `--update-to stable` does, whether a search works. */
function fakeYtDlp(options: { version: string; updatesTo?: string; updateFails?: string; searchWorks?: boolean; pip?: boolean }) {
  const machine = { version: options.version, previous: null as string | null, calls: [] as string[] }
  const exec = async (_file: string, args: string[]): Promise<ExecResult> => {
    machine.calls.push(args[0]!)
    if (args[0] === '--version') return { code: 0, stdout: `${machine.version}\n`, stderr: '' }
    if (args[0] === '--update-to') {
      if (options.pip) return { code: 1, stdout: '', stderr: 'ERROR: You installed yt-dlp with pip or using the wheel from PyPi; Use that to update' }
      if (options.updateFails) return { code: 100, stdout: '', stderr: `ERROR: ${options.updateFails}` }
      if (options.updatesTo) machine.version = options.updatesTo
      return { code: 0, stdout: options.updatesTo ? `Updated yt-dlp to stable@${options.updatesTo}` : 'yt-dlp is up to date', stderr: '' }
    }
    // the smoke test's search
    return options.searchWorks === false ? { code: 1, stdout: '', stderr: 'ERROR: Unable to extract' } : { code: 0, stdout: JSON.stringify({ entries: [{ id: 'x' }] }), stderr: '' }
  }
  return { machine, exec, copyFile: (from: string, to: string) => (to.endsWith('.previous') ? (machine.previous = machine.version) : (machine.version = machine.previous!)) }
}

const setup = (yt: ReturnType<typeof fakeYtDlp>, over: { now?: () => Date; busy?: () => boolean } = {}) => {
  const dir = mkdtempSync(join(tmpdir(), 'ytdlp-upd-'))
  const log = { info: vi.fn(), error: vi.fn() }
  const updater = createYtDlpUpdater({ binary: () => '/bin/yt-dlp', stateFile: join(dir, 'state.json'), exec: yt.exec, copyFile: yt.copyFile, now: over.now ?? (() => new Date('2026-11-28T12:00:00Z')), busy: over.busy ?? (() => false), log })
  return { updater, log, stateFile: join(dir, 'state.json') }
}

describe('yt-dlp keeps itself current (#988)', () => {
  it('updates to the newer stable version, keeps the previous binary, logs and remembers it', async () => {
    const yt = fakeYtDlp({ version: '2026.08.19', updatesTo: '2026.11.23' })
    const { updater, log, stateFile } = setup(yt)
    const state = await updater.check('test')
    expect(state).toMatchObject({ version: '2026.11.23', lastResult: 'updated', lastCheckAt: '2026-11-28T12:00:00.000Z' })
    expect(yt.machine.calls).toContain('--update-to')
    expect(yt.machine.previous).toBe('2026.08.19')
    expect(log.info).toHaveBeenCalledWith(expect.objectContaining({ from: '2026.08.19', to: '2026.11.23' }), 'yt-dlp updated')
    expect(JSON.parse(readFileSync(stateFile, 'utf8')).version).toBe('2026.11.23')
    expect(updater.statusLine()).toBe('yt-dlp 2026.11.23 (checked 2026-11-28)')
  })

  it('puts the previous binary back when the new one fails its smoke test', async () => {
    const yt = fakeYtDlp({ version: '2026.08.19', updatesTo: '2026.11.30', searchWorks: false })
    const { updater, log } = setup(yt)
    expect(await updater.check('test')).toMatchObject({ lastResult: 'rolled-back', version: '2026.08.19' })
    expect(yt.machine.version).toBe('2026.08.19')
    expect(log.error).toHaveBeenCalledWith(expect.objectContaining({ to: '2026.11.30' }), 'yt-dlp update broke - previous version restored')
    expect(updater.statusLine()).toContain('rolled back')
  })

  it('an up-to-date yt-dlp needs no smoke test; an unreachable server is retried later and keeps the old binary', async () => {
    const current = fakeYtDlp({ version: '2026.11.23' })
    expect(await setup(current).updater.check('test')).toMatchObject({ lastResult: 'up-to-date' })
    expect(current.machine.calls.filter((c) => c.startsWith('--flat'))).toEqual([])
    const offline = fakeYtDlp({ version: '2026.08.19', updateFails: 'Unable to download JSON metadata' })
    const { updater } = setup(offline)
    expect(await updater.check('test')).toMatchObject({ lastResult: 'failed', lastCheckAt: null, version: '2026.08.19' })
  })

  it('says when yt-dlp is not the standalone binary and cannot update itself', async () => {
    expect(await setup(fakeYtDlp({ version: '2026.08.19', pip: true })).updater.check('test')).toMatchObject({ lastResult: 'not-self-updating' })
  })

  it('checks weekly: not again within a week of a check, again after it; a failed attempt is retried after a few hours, not at once', async () => {
    let now = new Date('2026-11-28T12:00:00Z')
    const yt = fakeYtDlp({ version: '2026.11.23' })
    const { updater } = setup(yt, { now: () => now })
    await updater.tick()
    const checks = () => yt.machine.calls.filter((c) => c === '--update-to').length
    expect(checks()).toBe(1)
    now = new Date('2026-12-04T12:00:00Z')
    await updater.tick()
    expect(checks()).toBe(1)
    now = new Date('2026-12-05T13:00:00Z')
    await updater.tick()
    expect(checks()).toBe(2)
  })

  it('never updates while yt-dlp runs', async () => {
    const yt = fakeYtDlp({ version: '2026.08.19', updatesTo: '2026.11.23' })
    const { updater } = setup(yt, { busy: () => true })
    await updater.check('test')
    expect(yt.machine.calls).toEqual([])
  })

  it('a download that failed like an outdated yt-dlp starts a check at once - at most once an hour; other failures do not', async () => {
    const yt = fakeYtDlp({ version: '2026.08.19', updatesTo: '2026.11.23' })
    const { updater } = setup(yt)
    await updater.downloadFailed('yt-dlp exited with code 1: ERROR: [youtube] abc: Video unavailable')
    expect(yt.machine.calls).toEqual([])
    await updater.downloadFailed('ERROR: [youtube] abc: Sign in to confirm you’re not a bot')
    await updater.downloadFailed('ERROR: unable to download video data: HTTP Error 403: Forbidden')
    expect(yt.machine.calls.filter((c) => c === '--update-to')).toHaveLength(1)
    expect(OUTDATED_SIGNATURE.test('nsig extraction failed: You may experience throttling')).toBe(true)
  })
})
