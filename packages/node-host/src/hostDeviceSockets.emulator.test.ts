import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'

/**
 * A Ui24R reached by the host over its WebSocket (manifest `wsDevice`, architecture review point 2, step 2b), against the Ui24R emulator: the real add-on
 * in its sandbox, a real connection held by the host. A second client plays the desk's own web app. Needs ~/Device Emulators; off by default:
 *
 *   STAGEBOARD_HW_EMULATORS=1 npx vitest run src/hostDeviceSockets.emulator.test.ts
 */
const EMULATOR = `${process.env.HOME}/Device Emulators/Soundcraft UI24R Emulator/.venv/bin/ui24r-emulator`
const enabled = process.env.STAGEBOARD_HW_EMULATORS === '1' && existsSync(EMULATOR)
const PORT = 18_924

const docs = new Map<string, Record<string, unknown>>()
vi.mock('./database.js', () => ({
  allDocs: async (_c: unknown, _db: string, o: { startkey: string; endkey: string }) => [...docs.entries()].filter(([id]) => id >= o.startkey && id <= o.endkey).map(([, d]) => d),
  getDoc: async (_c: unknown, _db: string, id: string) => docs.get(id) ?? null,
}))
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const until = async (check: () => boolean, ms = 8000) => {
  for (let waited = 0; waited < ms && !check(); waited += 50) await sleep(50)
}

describe.skipIf(!enabled)('a Ui24R on the network, held by the host: its state both ways (emulator)', () => {
  it('the desk\'s dump becomes the state; its web app moves a fader and the state follows; a cue sets the desk', async () => {
    const { createHostDeviceInputs } = await import('./hostDeviceInputs.js')
    const { createAddonMethods, allAddonInfos } = await import('./addons/addonMethods.js')
    const { createAddonPlugin } = await import('./plugins/addonPlugin.js')
    const emulator: ChildProcess = spawn(EMULATOR, ['run', '--port', String(PORT)], { stdio: 'ignore' })
    const webApp: WebSocket[] = []
    try {
      await sleep(1200)
      docs.clear()
      docs.set('logical-devices:ui', { _id: 'logical-devices:ui', id: 'ui', name: 'Ui24R', capability: 'ui24r-control', pluginId: 'soundcraft-ui24r', executionTarget: 'laptop' })
      docs.set('device-transport-config:laptop:ui', { id: 'laptop:ui', deviceId: 'laptop', logicalDeviceId: 'ui', transportId: 'network-ws', values: { host: '127.0.0.1', port: String(PORT) } })
      const methods = createAddonMethods()
      const state = new Map<string, unknown>()
      methods.onState((_id, body) => void state.set((body as { key: string }).key, (body as { value: unknown }).value))
      const inputs = createHostDeviceInputs({ database: {} as never, workspaceId: 'band', hostId: 'laptop', midi: { inputs: () => [], outputs: () => [], send: () => false, sendAndWait: async () => undefined, listen: () => null }, methods, addons: allAddonInfos, log: { info: () => {}, error: () => {} }, intervalMs: 60_000 })
      await inputs.sync()
      expect(inputs.listening()).toEqual({ ui: `ws://127.0.0.1:${PORT}/` })

      // Connected: the dump - 24 inputs on main and 10 auxes, and their mutes.
      await until(() => state.size >= 24 * 11 + 24)
      expect(state.size).toBe(24 * 11 + 24)
      expect(state.get('level.1.main')).toBe(0)

      // The desk's own web app moves input 3 on Aux 2 to -10 dB: every client hears it, the host's too.
      const app = new WebSocket(`ws://127.0.0.1:${PORT}/`)
      webApp.push(app)
      await new Promise((resolve) => app.addEventListener('open', resolve))
      app.send('3:::SETD^i.2.aux.1.value^0.52941176471')
      await until(() => state.get('level.3.2') === -10)
      expect(state.get('level.3.2')).toBe(-10)

      // A cue through the host's plug-in: input 5 to -6 dB on main - the desk echoes it to its web app.
      const heard: string[] = []
      app.addEventListener('message', (event) => void heard.push(String(event.data)))
      const plugin = createAddonPlugin(allAddonInfos().find((info) => info.id === 'soundcraft-ui24r')!, { methods })
      expect(await plugin.trigger({ type: 'mixer.setLevel', payload: { channel: 5, mix: 'main', db: -6 }, logicalDeviceId: 'ui' })).toMatchObject({ status: 'ok' })
      await until(() => heard.some((frame) => frame.includes('i.4.mix^0.6127')))
      expect(heard.some((frame) => frame.includes('i.4.mix^0.6127'))).toBe(true)
      expect(state.get('level.5.main')).toBe(-6)
      // A device the host holds no connection for: not connected, nothing sent.
      expect(await plugin.trigger({ type: 'mixer.setLevel', payload: { channel: 5, mix: 'main', db: -6 }, logicalDeviceId: 'elsewhere' })).toMatchObject({ status: 'error' })
      inputs.stop()
    } finally {
      for (const app of webApp) app.close()
      emulator.kill()
    }
  }, 30_000)
})
