import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, vi } from 'vitest'

/**
 * The desk's state both ways against the CQ-18T emulator (docs/36 §5a, architecture review point 2): the real add-on in its sandbox, real MIDI over
 * a virtual port, the host's listening path. The desk side is `testTools/cq18tDesk.py` - the emulator in-process, "touched" from stdin as if someone
 * moved a fader on the desk. Needs the emulator's virtualenv (~/Device Emulators/Allen Heath CQ18T Emulator/.venv) and ALSA; off by default:
 *
 *   STAGEBOARD_HW_EMULATORS=1 npx vitest run src/hostDeviceInputs.emulator.test.ts
 */
const PYTHON = `${process.env.HOME}/Device Emulators/Allen Heath CQ18T Emulator/.venv/bin/python3`
const enabled = process.env.STAGEBOARD_HW_EMULATORS === '1' && existsSync(PYTHON)

const docs = new Map<string, Record<string, unknown>>()
vi.mock('./database.js', () => ({
  allDocs: async (_c: unknown, _db: string, o: { startkey: string; endkey: string }) => [...docs.entries()].filter(([id]) => id >= o.startkey && id <= o.endkey).map(([, d]) => d),
  getDoc: async (_c: unknown, _db: string, id: string) => docs.get(id) ?? null,
}))

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const until = async (check: () => boolean, ms = 5000) => {
  for (let waited = 0; waited < ms && !check(); waited += 20) await sleep(20)
}

/** The emulated desk: `say` a desk-side action, `levelAt` what the desk holds at an address. */
function startDesk(portName: string) {
  const desk: ChildProcess = spawn(PYTHON, [fileURLToPath(new URL('./testTools/cq18tDesk.py', import.meta.url)), portName], { stdio: ['pipe', 'pipe', 'inherit'] })
  const lines: string[] = []
  createInterface({ input: desk.stdout! }).on('line', (line) => lines.push(line))
  const take = async (prefix: string) => {
    await until(() => lines.some((l) => l.startsWith(prefix)))
    const at = lines.findIndex((l) => l.startsWith(prefix))
    if (at < 0) throw new Error(`the desk did not say ${prefix}`)
    return lines.splice(at, 1)[0]!
  }
  return {
    ready: () => take('READY'),
    say: async (command: string) => (desk.stdin!.write(`${command}\n`), take('OK')),
    levelAt: async (msb: number, lsb: number) => (desk.stdin!.write(`get-level ${msb} ${lsb}\n`), Number((await take('LEVEL')).split(' ')[1])),
    stop: () => desk.kill(),
  }
}

describe.skipIf(!enabled)('a CQ-18T plugged into the host: its state both ways (emulator)', () => {
  it('the whole state on connect; a change on the desk arrives; what StageBoard sets lands in the desk', async () => {
    const { createHostDeviceInputs } = await import('./hostDeviceInputs.js')
    const { createAddonMethods, allAddonInfos } = await import('./addons/addonMethods.js')
    const { sharedNativeMidi } = await import('./nativeMidi.js')
    const desk = startDesk('CQ-18T StageBoard Test')
    try {
      await desk.ready()
      await sleep(300)
      const midi = sharedNativeMidi()
      const port = (midi.outputs() ?? []).find((name) => name.includes('CQ-18T StageBoard Test'))
      expect(port).toBeTruthy()
      docs.clear()
      docs.set('logical-devices:desk', { _id: 'logical-devices:desk', id: 'desk', name: 'CQ', capability: 'cq18t-control', pluginId: 'cq18t-mixer', executionTarget: 'laptop' })
      docs.set('device-transport-config:laptop:desk', { id: 'laptop:desk', deviceId: 'laptop', logicalDeviceId: 'desk', transportId: 'usb-midi', values: { midiOutputId: port, midiChannel: '1' } })
      const methods = createAddonMethods()
      const state = new Map<string, unknown>()
      methods.onState((_id, body) => void state.set((body as { key: string }).key, (body as { value: unknown }).value))
      const inputs = createHostDeviceInputs({ database: {} as never, workspaceId: 'band', hostId: 'laptop', midi, methods, addons: allAddonInfos, log: { info: () => {}, error: () => {} }, intervalMs: 60_000 })
      await inputs.sync()
      expect(Object.keys(inputs.listening())).toEqual(['desk'])

      // Connected: every level and mute of the `mixer` vocabulary, asked and answered.
      await until(() => state.size >= 129)
      expect(state.size).toBe(129)

      // A fader moved on the desk: Ip3 -> Out2 to -10 dB (taper 0x1f00), and the main mute.
      await desk.say(`level ${0x40} ${0x5d} ${0x1f00}`)
      await until(() => state.get('level.3.2') === -10)
      expect(state.get('level.3.2')).toBe(-10)
      await desk.say(`mute ${0x00} ${0x44} 1`)
      await until(() => state.get('mute.main') === true)
      expect(state.get('mute.main')).toBe(true)

      // StageBoard sets Ip5 -> Out1 to -6 dB: the state says so at once, and the desk holds the taper value at that send's address (0x40, 0x74).
      const answer = await methods.call('cq18t-mixer', 'event', { type: 'mixer.setLevel', payload: { channel: 5, mix: 1, db: -6 }, device: 'desk', midiChannel: 1 }, { grants: [`midi-out:${port}`] })
      expect(answer).toMatchObject({ ok: true, body: { status: 'ok' } })
      expect(state.get('level.5.1')).toBe(-6)
      await sleep(200)
      expect(await desk.levelAt(0x40, 0x74)).toBe(0x2580)
      inputs.stop()
    } finally {
      desk.stop()
    }
  }, 30_000)
})
