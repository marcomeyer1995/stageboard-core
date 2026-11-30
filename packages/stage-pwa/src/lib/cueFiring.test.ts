import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { LogicalDevice, PluginInstallation, ShowCue } from 'shared-types'

const localMixerApplyEvent = vi.fn()
vi.mock('../store/useLocalMixerStore', () => ({
  useLocalMixerStore: { getState: () => ({ applyEvent: localMixerApplyEvent }) },
}))
vi.mock('../store/useLocalLightingStore', () => ({
  useLocalLightingStore: { getState: () => ({ applyEvent: vi.fn() }) },
}))

const triggerShowControl = vi.hoisted(() => vi.fn())
vi.mock('./showControlClient', () => ({ triggerShowControl }))

// cueFiring.ts -> clientTranslator.ts now also registers kemperTranslator.ts, which
// transitively imports workspaceDb.ts - constructs a real PouchDB at module load time,
// unavailable under happy-dom (see SystemView.test.tsx/workspaceDb.test.ts's identical mock).
vi.mock('pouchdb-browser', () => ({
  default: class FakePouchDB {
    sync() {
      return { on: () => this, cancel: () => {} }
    }
  },
}))

const { fireCue, TABLET_ONLY_MESSAGE } = await import('./cueFiring')

// 'mixer', not 'midi-input': clientTranslator.ts's static Translator registry (#98) only
// backs mixer/lighting today, so these are the two capabilities where 'local-mine' is actually
// reachable - the two-Kempers-style naming is illustrative, the capability is what the routing
// logic actually keys off.
function mixerDevice(overrides: Partial<LogicalDevice> & Pick<LogicalDevice, 'id' | 'name'>): LogicalDevice {
  return { capability: 'mixer', pluginId: null, executionTarget: null, ...overrides }
}

function plugin(overrides: Partial<PluginInstallation> = {}): PluginInstallation {
  return {
    id: 'mock-mixer',
    name: 'Mock Mixer',
    version: '0.0.1',
    runtime: 'both',
    capabilities: ['mixer'],
    transports: [],
    hardwareIds: [],
    enabled: true,
    installedAt: 0,
    ...overrides,
  }
}

function cue(overrides: Partial<ShowCue> & Pick<ShowCue, 'targetLogicalDeviceId'>): ShowCue {
  return { id: 'cue-1', timeMs: 1000, type: 'set_volume', ...overrides }
}

describe('fireCue', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('does nothing when the target Logical Device no longer exists', async () => {
    const mixer1 = mixerDevice({ id: 'mixer-1', name: "Guitarist 1's Rig" })
    await fireCue(cue({ targetLogicalDeviceId: 'gone' }), {
      deviceId: 'me',
      logicalDevices: [mixer1],
      installed: [],
      sendsHostCues: true,
    })
    expect(triggerShowControl).not.toHaveBeenCalled()
  })

  it('forwards to the Host plugin when unbound and a plugin is reachable', async () => {
    const mixer1 = mixerDevice({ id: 'mixer-1', name: "Guitarist 1's Rig" })
    await fireCue(cue({ targetLogicalDeviceId: mixer1.id, payload: { channel: 'Band', volume: 80 } }), {
      deviceId: 'me',
      logicalDevices: [mixer1],
      installed: [plugin()],
      sendsHostCues: true,
    })
    expect(triggerShowControl).toHaveBeenCalledWith('mock-mixer', {
      type: 'set_volume',
      payload: { channel: 'Band', volume: 80 },
      logicalDeviceId: 'mixer-1', // #149: which instance the cue is for
    })
  })

  it('#102: two Logical Devices sharing a capability each resolve their own independent binding', async () => {
    const mixer1 = mixerDevice({ id: 'mixer-1', name: "Guitarist 1's Rig", executionTarget: 'me' })
    const mixer2 = mixerDevice({ id: 'mixer-2', name: "Guitarist 2's Rig", executionTarget: 'someone-else' })
    const ctx = { deviceId: 'me', logicalDevices: [mixer1, mixer2], installed: [plugin()], sendsHostCues: true }

    await fireCue(cue({ id: 'cue-for-1', targetLogicalDeviceId: mixer1.id }), ctx)
    expect(localMixerApplyEvent).toHaveBeenCalledTimes(1) // bound to this device - fires locally
    expect(triggerShowControl).not.toHaveBeenCalled()

    await fireCue(cue({ id: 'cue-for-2', targetLogicalDeviceId: mixer2.id }), ctx)
    // Bound to a different device ('local-other') - this device does nothing at all, no relay
    // call: the other tablet's own scheduler instance handles it independently (docs/00 §6).
    expect(localMixerApplyEvent).toHaveBeenCalledTimes(1)
    expect(triggerShowControl).not.toHaveBeenCalled()
  })

  it('does nothing when the binding points at this tablet but nothing can execute it locally', async () => {
    const mixer1 = mixerDevice({ id: 'mixer-1', name: "Guitarist 1's Rig", executionTarget: 'me' })
    await fireCue(cue({ targetLogicalDeviceId: mixer1.id }), {
      deviceId: 'me',
      logicalDevices: [mixer1],
      installed: [], // no client-runtime plugin installed for mixer
      sendsHostCues: true,
    })
    expect(localMixerApplyEvent).not.toHaveBeenCalled()
    expect(triggerShowControl).not.toHaveBeenCalled()
  })

  it('an explicitly pinned pluginId wins over auto-resolution', async () => {
    const mixer1 = mixerDevice({
      id: 'mixer-1',
      name: "Guitarist 1's Rig",
      executionTarget: 'stage-pc',
      pluginId: 'specific-plugin',
    })
    await fireCue(cue({ targetLogicalDeviceId: mixer1.id }), {
      deviceId: 'me',
      logicalDevices: [mixer1],
      installed: [plugin({ id: 'specific-plugin' }), plugin({ id: 'other-plugin' })],
      sendsHostCues: true,
      world: { hostIds: ['stage-pc'], deviceIds: ['me'] },
    })
    expect(triggerShowControl).toHaveBeenCalledWith('specific-plugin', expect.anything())
  })

  it('a server cue goes out from the master only - not once per tablet (2026-10-08)', async () => {
    const mixer1 = mixerDevice({ id: 'mixer-1', name: 'Pult' })
    expect(await fireCue(cue({ targetLogicalDeviceId: mixer1.id }), { deviceId: 'me', logicalDevices: [mixer1], installed: [plugin()], sendsHostCues: false })).toBeNull()
    expect(triggerShowControl).not.toHaveBeenCalled()
  })

  it('reports what happened for the Nachbericht (#8): sent, failed with the reason, or missed', async () => {
    const mixer1 = mixerDevice({ id: 'mixer-1', name: 'Pult' })
    vi.mocked(triggerShowControl).mockResolvedValueOnce({ status: 'ok' })
    expect(await fireCue(cue({ targetLogicalDeviceId: mixer1.id }), { deviceId: 'me', logicalDevices: [mixer1], installed: [plugin()], sendsHostCues: true })).toEqual({ target: 'Pult', ok: true })
    vi.mocked(triggerShowControl).mockResolvedValueOnce({ status: 'error', message: 'Pult antwortet nicht' })
    expect(await fireCue(cue({ targetLogicalDeviceId: mixer1.id }), { deviceId: 'me', logicalDevices: [mixer1], installed: [plugin()], sendsHostCues: true })).toEqual({ target: 'Pult', ok: false, message: 'Pult antwortet nicht' })
    expect(await fireCue(cue({ targetLogicalDeviceId: 'gone' }), { deviceId: 'me', logicalDevices: [mixer1], installed: [], sendsHostCues: true })).toMatchObject({ ok: false, message: expect.stringContaining('nicht gefunden') })
  })

  it('a tablet-only add-on with no tablet chosen is missed in words - never sent to the Host', async () => {
    const kemper: LogicalDevice = { id: 'kemper', name: 'Kemper', capability: 'kemper-control', pluginId: 'kemper-profiler', executionTarget: null }
    const installed = [plugin({ id: 'kemper-profiler', name: 'Kemper Profiler', runtime: 'device', capabilities: ['kemper-control'] })]
    expect(await fireCue(cue({ targetLogicalDeviceId: 'kemper' }), { deviceId: 'me', logicalDevices: [kemper], installed, sendsHostCues: true })).toEqual({ target: 'Kemper', ok: false, message: TABLET_ONLY_MESSAGE })
    expect(await fireCue(cue({ targetLogicalDeviceId: 'kemper' }), { deviceId: 'me', logicalDevices: [kemper], installed, sendsHostCues: false })).toBeNull()
    expect(triggerShowControl).not.toHaveBeenCalled()
  })

  describe('ahead-of-time dispatch (#477)', () => {
    it('a Host cue carries scheduledAt - the gateway holds it until then', async () => {
      const mixer1 = mixerDevice({ id: 'mixer-1', name: 'Pult' })
      await fireCue(cue({ targetLogicalDeviceId: mixer1.id }), {
        deviceId: 'me',
        logicalDevices: [mixer1],
        installed: [plugin()],
        sendsHostCues: true,
        timing: { scheduledAt: 5_000.4, hostNow: () => 4_920 },
      })
      expect(triggerShowControl).toHaveBeenCalledWith('mock-mixer', expect.objectContaining({ scheduledAt: 5_000 }))
    })

    it('a Translator that acts on receipt is called only once the moment has come', async () => {
      vi.useFakeTimers()
      try {
        const mixer1 = mixerDevice({ id: 'mixer-1', name: 'Pult', executionTarget: 'me' })
        let now = 1_000
        const fired = fireCue(cue({ targetLogicalDeviceId: mixer1.id }), {
          deviceId: 'me',
          logicalDevices: [mixer1],
          installed: [plugin()],
          sendsHostCues: true,
          timing: { scheduledAt: 1_080, hostNow: () => now },
        })
        await vi.advanceTimersByTimeAsync(79)
        expect(localMixerApplyEvent).not.toHaveBeenCalled()
        now = 1_080
        await vi.advanceTimersByTimeAsync(1)
        await fired
        expect(localMixerApplyEvent).toHaveBeenCalledTimes(1)
        // No scheduledAt for a Translator that wouldn't honour it.
        expect(localMixerApplyEvent.mock.calls[0]?.[0]).not.toHaveProperty('scheduledAt')
      } finally {
        vi.useRealTimers()
      }
    })

    it("a Translator whose plugin declares honoursScheduledAt gets the event at once, with scheduledAt", async () => {
      const mixer1 = mixerDevice({ id: 'mixer-1', name: 'Pult', executionTarget: 'me' })
      const scheduling = plugin({ timing: [{ capability: 'mixer', timingClass: 'soft', honoursScheduledAt: true }] })
      const outcome = await fireCue(cue({ targetLogicalDeviceId: mixer1.id }), {
        deviceId: 'me',
        logicalDevices: [mixer1],
        installed: [scheduling],
        sendsHostCues: true,
        timing: { scheduledAt: 99_000, hostNow: () => 1_000 },
      })
      expect(localMixerApplyEvent).toHaveBeenCalledWith(expect.objectContaining({ scheduledAt: 99_000 }))
      expect(outcome?.scheduledLocally).toBe(true)
    })
  })
})
