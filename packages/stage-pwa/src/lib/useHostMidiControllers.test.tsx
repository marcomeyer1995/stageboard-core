import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('pouchdb-browser', () => ({
  default: class FakePouchDB {
    sync() {
      return { on: () => this, cancel: () => {} }
    }
  },
}))
vi.mock('./hostUrl', () => ({ getHostUrl: () => 'https://stage.test' }))
const presses = vi.hoisted(() => ({ pressTrigger: vi.fn(async () => null), releaseTrigger: vi.fn(() => null) }))
vi.mock('./triggerPress', () => presses)
vi.mock('./showMode', () => ({ useShowMode: () => ({ canControl: true }), useShowModeOnDemand: () => ({ canControl: true }) }))

const { useLogicalDevicesStore } = await import('../store/useLogicalDevicesStore')
const { useMidiControllerRulesStore } = await import('../store/useMidiControllerRulesStore')
const { useShowStateStore } = await import('../store/useShowStateStore')
const { useWorkspaceStore } = await import('../store/useWorkspaceStore')
const { useHostMidiControllers, useHostMidiLearning, midiLearn } = await import('./useMidiControllers')
const { useTargetWorldStore } = await import('./targetWorld')

class FakeEventSource {
  static open: FakeEventSource[] = []
  onmessage: ((event: MessageEvent<string>) => void) | null = null
  closed = false
  constructor(public url: string) {
    FakeEventSource.open.push(this)
  }
  close() {
    this.closed = true
  }
  emit(data: object) {
    act(() => this.onmessage?.({ data: JSON.stringify(data) } as MessageEvent<string>))
  }
}
const live = () => FakeEventSource.open.filter((s) => !s.closed)
const next = { kind: 'momentary' as const, press: { kind: 'show' as const, op: 'next' as const }, release: { kind: 'none' as const } }

beforeEach(() => {
  vi.clearAllMocks()
  FakeEventSource.open = []
  vi.stubGlobal('EventSource', FakeEventSource)
  useWorkspaceStore.setState({ activeWorkspaceId: 'band' })
  // A controller plugged into the band's host, bound by the host's id.
  useTargetWorldStore.setState({ world: { hostIds: ['stage-pc'], deviceIds: ['me'], currentHostId: 'stage-pc' } })
  useLogicalDevicesStore.setState({ devices: [{ id: 'fcb', name: 'FCB', capability: 'midi-controller', pluginId: 'midi-controller', executionTarget: 'stage-pc' }] })
  useMidiControllerRulesStore.setState({ docs: [{ id: 'fcb', rules: [{ id: 'r1', trigger: { message: 'note', channel: 1, number: 36 }, behavior: next }] }] })
  useShowStateStore.setState({ isMaster: true, deviceId: 'me', state: { ...useShowStateStore.getState().state, drivingDeviceId: 'me' } })
  useHostMidiLearning.setState({ learning: false })
})
afterEach(() => vi.unstubAllGlobals())

describe('MIDI controllers plugged into a host (#964)', () => {
  it('the device driving the show follows the host\'s midi-in stream and runs the controller\'s rules - press and release', () => {
    renderHook(() => useHostMidiControllers())
    expect(live().map((s) => s.url)).toEqual(['https://stage.test/workspaces/band/midi-in/stream'])
    live()[0]!.emit({ device: 'fcb', data: [0x90, 36, 100], at: 1 })
    expect(presses.pressTrigger).toHaveBeenCalledWith('midi:fcb:r1', next, { canControl: true })
    live()[0]!.emit({ device: 'fcb', data: [0x80, 36, 0], at: 2 })
    expect(presses.releaseTrigger).toHaveBeenCalledWith('midi:fcb:r1', next, { canControl: true })
  })

  it('ignores a message of another device and a button without a rule', () => {
    renderHook(() => useHostMidiControllers())
    live()[0]!.emit({ device: 'someone-else', data: [0x90, 36, 100], at: 1 })
    live()[0]!.emit({ device: 'fcb', data: [0x90, 37, 100], at: 1 })
    expect(presses.pressTrigger).not.toHaveBeenCalled()
  })

  it('other devices keep no stream open - unless they learn a button of the host\'s controller', () => {
    useShowStateStore.setState({ isMaster: false, state: { ...useShowStateStore.getState().state, drivingDeviceId: 'someone' } })
    renderHook(() => useHostMidiControllers())
    expect(live()).toHaveLength(0)
    const learned: number[] = []
    act(() => useHostMidiLearning.getState().set(true))
    midiLearn.capture = (_id, event) => void learned.push(event.number)
    live()[0]!.emit({ device: 'fcb', data: [0x90, 40, 100], at: 1 })
    midiLearn.capture = null
    expect(learned).toEqual([40])
    expect(presses.pressTrigger).not.toHaveBeenCalled()
    act(() => useHostMidiLearning.getState().set(false))
    expect(live()).toHaveLength(0)
  })

  it('no controller on a host: no stream', () => {
    useLogicalDevicesStore.setState({ devices: [] })
    renderHook(() => useHostMidiControllers())
    expect(live()).toHaveLength(0)
  })
})
