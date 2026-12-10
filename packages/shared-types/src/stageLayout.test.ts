import { describe, expect, it } from 'vitest'
import { CABLE_SHAPES, LAYOUT, cableRoute, countCrossings, freeGroupSpot, groupAt, groupFrame, homesOf, layoutStage, placeNew, stageZones, tidyStage, zoneOf } from './stageLayout.js'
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

  describe('group boxes (Marco, 2026-12-09)', () => {
    const marco = { id: 'g-marco', zone: 'stage' as const }
    const gear = [
      person('marco', 'p-marco'),
      item('tab', 'stageboard', { group: 'g-marco' }),
      item('kemper', 'amp-modeller', { group: 'g-marco' }),
      item('rx', 'iem-receiver', { group: 'g-marco' }),
      person('caro', 'p-caro'),
      item('mix', 'mixer'),
      item('tx', 'iem-sender'),
    ]
    const withMarco = gear.map((e) => (e.id === 'marco' ? { ...e, group: 'g-marco' } : e))

    it('stands the members together as one block in the group’s zone - the group beats the zones', () => {
      const { positions } = layoutStage(withMarco, [], undefined, [marco])
      const ids = ['marco', 'tab', 'kemper', 'rx']
      // 4 members: 2 × 2, the person first.
      expect(new Set(ids.map((id) => positions[id]!.x)).size).toBe(2)
      expect(new Set(ids.map((id) => positions[id]!.y)).size).toBe(2)
      expect(positions.marco!.y).toBe(Math.min(...ids.map((id) => positions[id]!.y)))
      // The Kemper stands on the stage with Marco, not at the back with the mixer.
      expect(positions.kemper!.y).toBeGreaterThan(positions.mix!.y)
      // Caro stands beside the block, not in it.
      const frame = groupFrame(ids.map((id) => positions[id]!))!
      expect(groupAt(positions.caro!, [{ id: 'g-marco', rect: frame }])).toBeNull()
    })

    it('a group in the back zone stands in the back row; with the kit in it, in the middle', () => {
      const drums = { id: 'g-drums', zone: 'back' as const }
      const items = [item('kit', 'drums', { group: 'g-drums' }), item('pad', 'instrument', { group: 'g-drums' }), item('mix', 'mixer'), person('caro', 'p')]
      const { positions } = layoutStage(items, [], undefined, [drums])
      expect(positions.kit!.y).toBe(LAYOUT.top)
      expect(positions.pad!.y).toBe(LAYOUT.top)
      expect((positions.kit!.x + positions.pad!.x) / 2).toBe(LAYOUT.centerX)
      expect(positions.mix!.x).toBeLessThan(Math.min(positions.kit!.x, positions.pad!.x))
    })

    it('"Aufräumen" keeps a group together and nobody else inside its frame', () => {
      const setup: Pick<StageSetup, 'positions' | 'links'> = {
        positions: { marco: { x: 900, y: 600 }, tab: { x: 0, y: 0 }, kemper: { x: 600, y: 900 }, rx: { x: 300, y: 300 }, caro: { x: 450, y: 450 }, mix: { x: 100, y: 800 }, tx: { x: 700, y: 100 } },
        links: [link('tx', 'rx'), link('mix', 'tx'), link('kemper', 'mix'), link('tab', 'marco')],
      }
      const { positions, after, before } = tidyStage(withMarco, setup, 'straight', [marco])
      expect(after).toBeLessThanOrEqual(before)
      const frame = groupFrame(['marco', 'tab', 'kemper', 'rx'].map((id) => positions[id]!))!
      for (const id of ['caro', 'mix', 'tx']) expect(groupAt(positions[id]!, [{ id: 'g', rect: frame }]), id).toBeNull()
      expect(frame.w).toBeLessThanOrEqual(2 * LAYOUT.colW + LAYOUT.boxW)
    })

    it('new equipment of a group lands with its group mates where they stand now', () => {
      const setup = { positions: { marco: { x: 2000, y: 2000 }, tab: { x: 2000 + LAYOUT.colW, y: 2000 } }, links: [] }
      const items = [...withMarco.filter((e) => ['marco', 'tab', 'kemper'].includes(e.id))]
      const spot = placeNew(items, setup, 'kemper', [marco])
      expect(Math.abs(spot.x - 2000)).toBeLessThanOrEqual(LAYOUT.colW)
      expect(spot.y).toBe(2000 + LAYOUT.rowH)
    })

    it('a frame around its members with room for the name; an empty group where it was put', () => {
      expect(groupFrame([{ x: 0, y: 0 }])).toEqual({ x: -118, y: -84, w: 236, h: 134 })
      expect(groupFrame([], { x: 0, y: 0 })).toEqual({ x: -118, y: -84, w: 236, h: 134 })
      expect(groupFrame([])).toBeNull()
    })

    it('a box dropped on two frames lands in the smaller one', () => {
      const frames = [
        { id: 'big', rect: { x: 0, y: 0, w: 1000, h: 1000 } },
        { id: 'small', rect: { x: 100, y: 100, w: 200, h: 200 } },
      ]
      expect(groupAt({ x: 150, y: 150 }, frames)).toBe('small')
      expect(groupAt({ x: 600, y: 600 }, frames)).toBe('big')
      expect(groupAt({ x: 2000, y: 0 }, frames)).toBeNull()
    })
  })
})

describe('freeGroupSpot', () => {
  it('keeps the wanted spot when it is free', () => {
    expect(freeGroupSpot({ x: 500, y: 300 }, [{ x: 100, y: 100 }], [])).toEqual({ x: 500, y: 300 })
  })
  it('moves a new group off the boxes it would cover', () => {
    const boxes = [{ x: 500, y: 300 }, { x: 500, y: 400 }]
    const at = freeGroupSpot({ x: 500, y: 330 }, boxes, [])
    const f = groupFrame([], at)!
    for (const b of boxes) {
      const overlaps = b.x + LAYOUT.boxW / 2 > f.x && b.x - LAYOUT.boxW / 2 < f.x + f.w && b.y + LAYOUT.boxH / 2 > f.y && b.y - LAYOUT.boxH / 2 < f.y + f.h
      expect(overlaps).toBe(false)
    }
  })
  it('stays inside its zone', () => {
    const zone = { x: 0, y: 0, w: 1000, h: 300 }
    const f = groupFrame([], freeGroupSpot({ x: 300, y: 280 }, [{ x: 300, y: 150 }], [], zone))!
    expect(f.y + f.h).toBeLessThanOrEqual(300)
    expect(f.x).toBeGreaterThanOrEqual(0)
  })
})
