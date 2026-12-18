import { describe, expect, it, vi } from 'vitest'
import type { AdminContext } from './index.js'
import { hardwareAllow, hardwareSwitch } from './hardware.js'

vi.mock('../workspaceProvisioning.js', () => ({
  listWorkspaces: async () => [
    { workspaceId: 'a', workspaceName: 'Band A' },
    { workspaceId: 'b', workspaceName: 'Band B' },
  ],
}))

function context(over: { switchTo?: (id: string) => Promise<string | null>; on?: boolean } = {}) {
  const lines: string[] = []
  let on = over.on ?? false
  const ctx = {
    database: {},
    print: (line: string) => void lines.push(line),
    activeWorkspaceId: () => 'a',
    accountsFor: () => {
      throw new Error('unused')
    },
    hardware: {
      policy: { bandsMayTake: () => on, setBandsMayTake: (value: boolean) => void (on = value) },
      switchTo: over.switchTo ?? (async () => null),
    },
  } as unknown as AdminContext
  return { ctx, lines, isOn: () => on }
}

describe('hardware:switch', () => {
  it('lists the bands and marks the one the hardware serves', async () => {
    const { ctx, lines } = context()
    expect(await hardwareSwitch([], ctx)).toBe(0)
    expect(lines.join('\n')).toContain('a  Band A  (aktiv)')
  })
  it('switches to a band, also with the permission off', async () => {
    const switchTo = vi.fn(async () => null)
    const { ctx, lines } = context({ switchTo })
    expect(await hardwareSwitch(['b'], ctx)).toBe(0)
    expect(switchTo).toHaveBeenCalledWith('b')
    expect(lines.at(-1)).toContain('Band B')
  })
  it('prints the reason when the host refuses (a gig runs) and exits 1', async () => {
    const { ctx, lines } = context({ switchTo: async () => 'Ein Auftritt läuft' })
    expect(await hardwareSwitch(['b'], ctx)).toBe(1)
    expect(lines).toEqual(['Ein Auftritt läuft'])
  })
  it('refuses a band the host does not hold', async () => {
    const switchTo = vi.fn(async () => null)
    const { ctx } = context({ switchTo })
    expect(await hardwareSwitch(['zzz'], ctx)).toBe(1)
    expect(switchTo).not.toHaveBeenCalled()
  })
})

describe('hardware:allow', () => {
  it('shows, turns on and off, and rejects anything else', async () => {
    const { ctx, lines, isOn } = context()
    await hardwareAllow([], ctx)
    expect(lines[0]).toContain('nein')
    expect(await hardwareAllow(['on'], ctx)).toBe(0)
    expect(isOn()).toBe(true)
    expect(await hardwareAllow(['off'], ctx)).toBe(0)
    expect(isOn()).toBe(false)
    expect(await hardwareAllow(['maybe'], ctx)).toBe(1)
  })
})
