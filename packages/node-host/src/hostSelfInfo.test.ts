import { beforeEach, describe, expect, it } from 'vitest'
import * as deviceInfoStore from './deviceInfoStore.js'
import { reportHostSelf } from './hostSelfInfo.js'
import type { NativeMidi } from './nativeMidi.js'

const midi = (outputs: string[] | null): NativeMidi => ({ outputs: () => outputs, inputs: () => [], send: () => false, sendAndWait: async () => undefined, listen: () => null })

describe('reportHostSelf (#1036)', () => {
  beforeEach(() => deviceInfoStore.__resetDeviceInfoStoreForTests(() => 1000))

  it('puts the Host into the device info of every band that has reported, with its MIDI outputs', () => {
    deviceInfoStore.deviceInfo().report('band-a', { deviceId: 'tab', os: 'android', environment: 'native', syncStatus: 'idle' }, '10.0.0.5')
    reportHostSelf({ hostId: 'host-1', midi: midi(['Kemper 24:0']), now: () => 5000 })
    const entry = deviceInfoStore.getSnapshot('band-a').devices['host-1']
    expect(entry?.midiOutputs).toEqual(['Kemper 24:0'])
    expect(entry?.lastSeenAt).toBe(5000)
  })

  it('reports the ports as unknown (null) when MIDI cannot be opened, and picks up the boot band', () => {
    reportHostSelf({ hostId: 'host-1', midi: midi(null), extraWorkspaces: () => ['band-b'] })
    expect(deviceInfoStore.getSnapshot('band-b').devices['host-1']?.midiOutputs).toBeNull()
  })

  it('follows a port that goes away', () => {
    reportHostSelf({ hostId: 'h', midi: midi(['A']), extraWorkspaces: () => ['b'] })
    reportHostSelf({ hostId: 'h', midi: midi([]), extraWorkspaces: () => ['b'] })
    expect(deviceInfoStore.getSnapshot('b').devices['h']?.midiOutputs).toEqual([])
  })
})
