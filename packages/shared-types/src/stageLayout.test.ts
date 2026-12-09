import { describe, expect, it } from 'vitest'
import { CABLE_SHAPES, LAYOUT, cableRoute, countCrossings, homesOf, layoutStage, placeNew, stageZones, tidyStage, zoneOf } from './stageLayout.js'
import { addDeviceToMap, defaultStageMap, type EquipmentKind, type StageEquipment, type StageLink, type StageSetup } from './stageMap.js'

const item = (id: string, kind: EquipmentKind, extra: Partial<StageEquipment> = {}) => ({ id, kind, listener: null, ...extra }) as Pick<StageEquipment, 'id' | 'kind' | 'owner' | 'listener'>
const person = (id: string, profileId: string) => item(id, 'person', { listener: { kind: 'profile', profileId } })
const link = (from: string, to: string): StageLink => ({ id: `${from}>${to}`, from: { equipmentId: from, portId: 'out' }, to: { equipmentId: to, portId: 'in' }, signals: ['audio'] })

describe('stage layout (#749)', () => {
  it('puts every kind in a zone', () => {
    expect(zoneOf('drums')).toBe('back')
    expect(zoneOf('mixer')).toBe('back')
    expect(zoneOf('stageboard')).toBe('stage')
    expect(zoneOf('iem-sender')).toBe('rack')
    expect(zoneOf('pa')).toBe('hall')
  })

  it("finds a box's person by owner, else by the one person a cable ties it to", () => {
    const items = [person('ben', 'p-ben'), person('caro', 'p-caro'), item('amp', 'instrument-amp', { owner: 'p-ben' }), item('tab', 'stageboard'), item('mix', 'mixer')]
    const homes = homesOf(items, [link('tab', 'caro'), link('mix', 'ben'), link('mix', 'caro')])
    expect(homes.get('amp')).toBe('ben')
    expect(homes.get('tab')).toBe('caro')
    // Wired to two persons: the band's.
    expect(homes.has('mix')).toBe(false)
  })

  it('stands the drum kit in the middle of the back, the mixer left of it, the drummer in front of the kit', () => {
    const items = [person('ben', 'p-ben'), person('caro', 'p-caro'), item('kit', 'drums', { owner: 'p-ben' }), item('mix', 'mixer'), item('tab-ben', 'stageboard', { owner: 'p-ben' })]
    const { positions } = layoutStage(items, [])
    expect(positions.kit).toEqual({ x: LAYOUT.centerX, y: LAYOUT.top })
    expect(positions.mix!.x).toBeLessThan(positions.kit!.x)
    expect(positions.mix!.y).toBe(LAYOUT.top)
    expect(positions.ben).toEqual({ x: LAYOUT.centerX, y: LAYOUT.top + LAYOUT.rowH })
    expect(positions['tab-ben']!.y).toBe(LAYOUT.top + LAYOUT.rowH)
    // Caro stands in the front row, below the back.
    expect(positions.caro!.y).toBeGreaterThan(positions.ben!.y)
  })

  it('without a kit the mixer still goes to the back', () => {
    const { positions, zones } = layoutStage([person('caro', 'p'), item('mix', 'mixer'), item('pa', 'pa'), item('tx', 'iem-sender')], [])
    expect(positions.mix!.y).toBe(LAYOUT.top)
    const zone = (z: string) => zones.find((r) => r.zone === z)!
    const inside = (p: { x: number; y: number }, z: string) => p.x >= zone(z).x && p.x <= zone(z).x + zone(z).w && p.y >= zone(z).y && p.y <= zone(z).y + zone(z).h
    expect(inside(positions.mix!, 'back')).toBe(true)
    expect(inside(positions.caro!, 'stage')).toBe(true)
    expect(inside(positions.tx!, 'rack')).toBe(true)
    expect(inside(positions.pa!, 'hall')).toBe(true)
  })

  it('stacks a person’s gear below them, the wedge at the front edge', () => {
    const items = [person('caro', 'p'), item('wedge', 'wedge', { owner: 'p' }), item('tab', 'stageboard', { owner: 'p' }), item('iem', 'iem-receiver', { owner: 'p' })]
    const { positions } = layoutStage(items, [])
    expect([positions.caro!.y, positions.tab!.y, positions.iem!.y, positions.wedge!.y]).toEqual([...[0, 1, 2, 3].map((i) => positions.caro!.y + i * LAYOUT.rowH)])
    expect(new Set(Object.values(positions).map((p) => p.x)).size).toBe(1)
  })

  it('counts crossing cables, not cables that share a box', () => {
    const positions = { a: { x: 0, y: 0 }, b: { x: 100, y: 100 }, c: { x: 100, y: 0 }, d: { x: 0, y: 100 } }
    expect(countCrossings(positions, [link('a', 'b'), link('c', 'd')])).toBe(1)
    expect(countCrossings(positions, [link('a', 'b'), link('a', 'c')])).toBe(0)
  })

  it('"Aufräumen" leaves fewer crossings and every pinned box where it was', () => {
    // Two players with their senders in the rack, stood the wrong way round, plus a pinned PA.
    const items = [person('ben', 'p-ben'), person('caro', 'p-caro'), item('rx-ben', 'iem-receiver', { owner: 'p-ben' }), item('rx-caro', 'iem-receiver', { owner: 'p-caro' }), item('mix', 'mixer'), item('pa', 'pa')]
    const setup: Pick<StageSetup, 'positions' | 'links'> = {
      positions: {
        ben: { x: 100, y: 300 },
        caro: { x: 500, y: 300 },
        'rx-ben': { x: 500, y: 450 },
        'rx-caro': { x: 100, y: 450 },
        mix: { x: 300, y: 600 },
        pa: { x: 500, y: 900, pinned: true },
      },
      links: [link('rx-ben', 'ben'), link('rx-caro', 'caro'), link('mix', 'pa')],
    }
    const { positions, before, after } = tidyStage(items, setup)
    expect(before).toBeGreaterThan(0)
    expect(after).toBeLessThan(before)
    expect(positions.pa).toEqual({ x: 500, y: 900, pinned: true })
    expect(positions['rx-ben']!.x).toBe(positions.ben!.x)
    // No box on top of another.
    const all = Object.values(positions)
    for (const [i, p] of all.entries()) for (const q of all.slice(i + 1)) expect(Math.abs(p.x - q.x) >= LAYOUT.boxW || Math.abs(p.y - q.y) >= LAYOUT.boxH).toBe(true)
  })

  it('places new equipment by its person and never on top of a box', () => {
    const items = [person('caro', 'p'), item('tab', 'stageboard', { owner: 'p' })]
    const setup = { positions: { caro: { x: 500, y: 300 } }, links: [] }
    expect(placeNew(items, setup, 'tab')).toEqual({ x: 500, y: 300 + LAYOUT.rowH })
    // Its spot taken by a box moved there by hand: the nearest free one in the row.
    const taken = { positions: { caro: { x: 500, y: 300 }, other: { x: 500, y: 300 + LAYOUT.rowH, pinned: true } }, links: [] }
    const spot = placeNew(items, taken, 'tab')
    expect(spot.y).toBe(300 + LAYOUT.rowH)
    expect(Math.abs(spot.x - 500)).toBe(LAYOUT.colW)
  })

  it('a new device joins the map in its own column, the tablet below whoever is signed in', () => {
    const map = addDeviceToMap(defaultStageMap([{ id: 'd1', name: 'Fire' }]), { id: 'd2', name: 'Redmi' })
    const positions = map.setups[0]!.positions
    const boxes = Object.values(positions)
    for (const [i, p] of boxes.entries()) for (const q of boxes.slice(i + 1)) expect(Math.abs(p.x - q.x) >= LAYOUT.boxW || Math.abs(p.y - q.y) >= LAYOUT.boxH).toBe(true)
    const tablet = map.equipment.find((e) => e.deviceId === 'd2')!
    const listener = map.equipment.find((e) => e.listener?.kind === 'signed-in' && e.listener.deviceId === 'd2')!
    expect(positions[tablet.id]!.x).toBe(positions[listener.id]!.x)
    expect(positions[tablet.id]!.y).toBeGreaterThan(positions[listener.id]!.y)
  })

  it('draws the zones for the map as it stands', () => {
    const zones = stageZones([person('caro', 'p'), item('mix', 'mixer')], { positions: { caro: { x: 0, y: 0 }, mix: { x: 0, y: 0 } }, links: [] })
    expect(zones.map((z) => z.zone)).toEqual(['back', 'stage', 'hall'])
  })

  describe('cable shapes (#1122)', () => {
    const a = { x: 0, y: 0 }
    const b = { x: 300, y: 400 }

    it('straight: one line from box to box', () => {
      expect(cableRoute(a, b, 'straight')).toEqual({ d: 'M 0 0 L 300 400', points: [a, b], label: { x: 150, y: 200 } })
    })

    it('right-angled: down, across, down - sideways between boxes of one row', () => {
      const down = cableRoute(a, b, 'angular').points
      expect(down).toHaveLength(4)
      expect(down[1]!.x).toBe(0)
      expect(down[2]!.x).toBe(300)
      expect(down[1]!.y).toBe(down[2]!.y)
      const side = cableRoute(a, { x: 300, y: 10 }, 'angular').points
      expect(side[1]!.y).toBe(0)
      expect(side[1]!.x).toBe(side[2]!.x)
    })

    it('rounded: the same way with curved corners; curved: one smooth curve', () => {
      expect(cableRoute(a, b, 'rounded', 'x').points).toEqual(cableRoute(a, b, 'angular', 'x').points)
      expect(cableRoute(a, b, 'rounded').d).toContain(' Q ')
      const curve = cableRoute(a, b, 'curved')
      expect(curve.d).toMatch(/^M 0 0 C /)
      expect(curve.points[0]).toEqual(a)
      expect(curve.points.at(-1)).toEqual(b)
    })

    it('counts crossings on the shape that is drawn', () => {
      const positions = { a: { x: 0, y: 0 }, b: { x: 400, y: 300 }, c: { x: 300, y: 0 }, d: { x: 200, y: 300 } }
      const links = [link('a', 'b'), link('c', 'd')]
      expect(countCrossings(positions, links, 'straight')).toBe(1)
      expect(countCrossings(positions, links, 'angular')).toBe(1)
      const apart = { a: { x: 0, y: 0 }, b: { x: 100, y: 300 }, c: { x: 300, y: 0 }, d: { x: 120, y: 120 } }
      expect(countCrossings(apart, [link('a', 'b'), link('c', 'd')], 'straight')).toBe(0)
    })

    it('"Aufräumen" leaves no crossing in this map, whatever the shape', () => {
      const items = [person('ben', 'p-ben'), person('caro', 'p-caro'), item('rx-ben', 'iem-receiver', { owner: 'p-ben' }), item('rx-caro', 'iem-receiver', { owner: 'p-caro' }), item('tx', 'iem-sender')]
      const setup: Pick<StageSetup, 'positions' | 'links'> = {
        positions: { ben: { x: 100, y: 300 }, caro: { x: 500, y: 300 }, 'rx-ben': { x: 500, y: 450 }, 'rx-caro': { x: 100, y: 450 }, tx: { x: 300, y: 600 } },
        links: [link('rx-ben', 'ben'), link('rx-caro', 'caro'), link('tx', 'rx-ben'), link('tx', 'rx-caro')],
      }
      expect(tidyStage(items, setup, 'straight').before).toBeGreaterThan(0)
      for (const shape of CABLE_SHAPES) expect(tidyStage(items, setup, shape).after, shape).toBe(0)
    })
  })
})
