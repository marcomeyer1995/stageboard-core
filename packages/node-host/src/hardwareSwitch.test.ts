import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createHardwareSwitchPolicy, hardwareSwitchRefusal, type HardwareSwitchRequest } from './hardwareSwitch.js'

const base: HardwareSwitchRequest = { active: 'a', target: 'b', via: 'app', headless: true, bandsMayTake: true, gigRunning: false }

describe('hardwareSwitchRefusal', () => {
  it('lets a permitted app switch a headless host between gigs', () => {
    expect(hardwareSwitchRefusal(base)).toBeNull()
  })
  it('refuses every switch while a gig is running, also from the command and on a host with a screen', () => {
    for (const via of ['app', 'command'] as const) {
      for (const headless of [true, false]) {
        const refusal = hardwareSwitchRefusal({ ...base, via, headless, gigRunning: true })
        expect(refusal?.status).toBe(409)
        expect(refusal?.messageCode).toBe('hardware.gigRunning')
      }
    }
  })
  it('refuses the app on a headless host unless the owner allowed it', () => {
    const refusal = hardwareSwitchRefusal({ ...base, bandsMayTake: false })
    expect(refusal?.status).toBe(403)
    expect(refusal?.messageCode).toBe('hardware.takeoverOff')
  })
  it('always allows the command on the host', () => {
    expect(hardwareSwitchRefusal({ ...base, via: 'command', bandsMayTake: false })).toBeNull()
  })
  it('does not apply the permission to a host with a screen', () => {
    expect(hardwareSwitchRefusal({ ...base, headless: false, bandsMayTake: false })).toBeNull()
  })
  it('never refuses staying on the band or taking a host that serves none, even during a "gig"', () => {
    expect(hardwareSwitchRefusal({ ...base, target: 'a', gigRunning: true, bandsMayTake: false })).toBeNull()
    expect(hardwareSwitchRefusal({ ...base, active: null, gigRunning: true, bandsMayTake: false })).toBeNull()
  })
})

describe('createHardwareSwitchPolicy', () => {
  it('is off by default, remembers the choice and survives a new instance', () => {
    const dir = mkdtempSync(join(tmpdir(), 'hw-switch-'))
    try {
      const policy = createHardwareSwitchPolicy(join(dir, 'state'))
      expect(policy.bandsMayTake()).toBe(false)
      policy.setBandsMayTake(true)
      expect(createHardwareSwitchPolicy(join(dir, 'state')).bandsMayTake()).toBe(true)
      policy.setBandsMayTake(false)
      expect(policy.bandsMayTake()).toBe(false)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
