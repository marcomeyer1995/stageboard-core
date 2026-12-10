import type { EquipmentKind, StageEquipment, StageGroup, StageLink, StageSetup, StageZone } from './stageMap.js'


/**
 * Zones and auto-layout of the stage map (docs/31 §10, #749). Schematic, no measurements - seen from
 * the hall: the back of the stage at the top, the hall below it, the rack beside the stage.
 *
 * - **back**: the backline - amps, modellers, the stagebox, the drum kit in the middle and the mixer
 *   left of it (Marco, 2026-12-09); the drummer and their gear right in front of the kit.
 * - **stage**: one column per person, their gear below them (own equipment, or what a cable ties to
 *   them alone: the tablet that plays to them, their in-ear pack, their wedge).
 * - **rack**: what serves the whole band beside the stage - senders, receivers, interfaces, the host.
 * - **hall**: outside the stage - PA, lights, the audience.
 *
 * Nothing moves on its own: new equipment lands in its zone (`placeNew`), "Aufräumen" (`tidyStage`)
 * arranges every box not pinned so that as few cables as possible cross. A box moved by hand is
 * pinned and stays where it is.
 */

const ZONE_OF: Record<EquipmentKind, StageZone> = {
  drums: 'back',
  mixer: 'back',
  'instrument-amp': 'back',
  'amp-modeller': 'back',
  stagebox: 'back',
  person: 'stage',
  stageboard: 'stage',
  'iem-receiver': 'stage',
  'mic-sender': 'stage',
  microphone: 'stage',
  instrument: 'stage',
  'midi-controller': 'stage',
  'headphone-amp': 'stage',
  wedge: 'stage',
  'iem-sender': 'rack',
  'mic-receiver': 'rack',
  'audio-interface': 'rack',
  'di-box': 'rack',
  'midi-device': 'rack',
  'host-computer': 'rack',
  pa: 'hall',
  light: 'hall',
  hall: 'hall',
}

export const zoneOf = (kind: EquipmentKind): StageZone => ZONE_OF[kind]

/** The order below a person: what they look at first, the wedge at the front edge. */
const COLUMN_ORDER: readonly EquipmentKind[] = ['stageboard', 'iem-receiver', 'mic-sender', 'microphone', 'instrument', 'midi-controller', 'headphone-amp', 'wedge']

export interface StagePoint {
  x: number
  y: number
}
export interface StagePosition extends StagePoint {
  /** Moved by hand: "Aufräumen" leaves it where it is. */
  pinned?: boolean
}
export interface StageZoneRect {
  zone: StageZone
  x: number
  y: number
  w: number
  h: number
}

/** Map units, matched to the boxes the map draws (200 × 64). */
export const LAYOUT = { boxW: 200, boxH: 64, colW: 280, rowH: 96, centerX: 500, top: 80, zoneGap: 50 } as const
const PAD = 25

type Item = Pick<StageEquipment, 'id' | 'kind' | 'owner' | 'listener' | 'group'>
/** What the layout needs of a group box. */
export type GroupRef = Pick<StageGroup, 'id' | 'zone'>
type Link = Pick<StageLink, 'from' | 'to'> & { id?: string }

export interface StageLayout {
  positions: Record<string, StagePoint>
  zones: StageZoneRect[]
}

/**
 * Whose column a piece of equipment stands in: the person of its owner, else the one person a cable
 * ties it to directly. Null: the band's.
 */
export function homesOf(items: readonly Item[], links: readonly Link[]): Map<string, string> {
  const persons = items.filter((e) => e.kind === 'person')
  const homes = new Map<string, string>()
  for (const e of items) {
    if (e.kind === 'person') continue
    const owned = e.owner !== undefined ? persons.find((p) => p.listener?.kind === 'profile' && p.listener.profileId === e.owner) : undefined
    if (owned) {
      homes.set(e.id, owned.id)
      continue
    }
    const tied = new Set<string>()
    for (const l of links) {
      const other = l.from.equipmentId === e.id ? l.to.equipmentId : l.to.equipmentId === e.id ? l.from.equipmentId : null
      if (other && persons.some((p) => p.id === other)) tied.add(other)
    }
    if (tied.size === 1) homes.set(e.id, [...tied][0]!)
  }
  return homes
}

/** Units of one row (a box, or a group block `w` columns wide), each as close to where it wants to
 * be as the row allows, never overlapping. `x`: the unit's centre. */
function packRow(wanted: readonly { id: string; x: number; w?: number }[]): Map<string, number> {
  const sorted = [...wanted].sort((a, b) => a.x - b.x || a.id.localeCompare(b.id))
  const xs: number[] = []
  for (const [i, w] of sorted.entries()) xs.push(i === 0 ? w.x : Math.max(w.x, xs[i - 1]! + (((sorted[i - 1]!.w ?? 1) + (w.w ?? 1)) / 2) * LAYOUT.colW))
  // Pushed only to the right so far: shift the whole run back by its mean displacement.
  const shift = sorted.length === 0 ? 0 : sorted.reduce((s, w, i) => s + (xs[i]! - w.x), 0) / sorted.length
  return new Map(sorted.map((w, i) => [w.id, Math.round(xs[i]! - shift)]))
}

const mean = (values: readonly number[], fallback: number) => (values.length === 0 ? fallback : values.reduce((a, b) => a + b, 0) / values.length)

const ZONE_ORDER: readonly StageZone[] = ['stage', 'back', 'rack', 'hall']

/** A group's members as a block: the persons first, then what they look at, then the rest by zone. */
interface Block {
  id: string
  zone: StageZone
  members: Item[]
  w: number
  h: number
}
function blockOf(group: GroupRef, members: readonly Item[]): Block {
  const rank = (e: Item) => (e.kind === 'person' ? -1 : COLUMN_ORDER.includes(e.kind) ? COLUMN_ORDER.indexOf(e.kind) : 100 + ZONE_ORDER.indexOf(zoneOf(e.kind)))
  const sorted = [...members].sort((a, b) => rank(a) - rank(b) || a.id.localeCompare(b.id))
  const w = Math.max(1, Math.ceil(Math.sqrt(sorted.length)))
  return { id: group.id, zone: group.zone, members: sorted, w, h: Math.ceil(sorted.length / w) }
}
/** Every member of `block` with its centre at `cx`, its top row at `top`. */
function placeBlock(block: Block, cx: number, top: number, positions: Record<string, StagePoint>) {
  for (const [i, e] of block.members.entries()) positions[e.id] = { x: Math.round(cx + ((i % block.w) - (block.w - 1) / 2) * LAYOUT.colW), y: top + Math.floor(i / block.w) * LAYOUT.rowH }
}

/**
 * Every box where the zones put it, for `order` - the persons and stage groups in the front row from
 * left to right. The drummer (whoever the drum kit belongs to) stands behind the front row, at the
 * kit. A group (Marco, 2026-12-09) beats the zones: its members stand together as one block in the
 * group's zone.
 */
export function layoutStage(all: readonly Item[], links: readonly Link[], order?: readonly string[], groups: readonly GroupRef[] = []): StageLayout {
  const { colW, rowH, centerX, top, zoneGap } = LAYOUT
  const groupOf = (e: Item) => (e.group === undefined ? undefined : groups.find((g) => g.id === e.group))
  const blocks = groups.flatMap((g) => {
    const members = all.filter((e) => e.group === g.id)
    return members.length > 0 ? [blockOf(g, members)] : []
  })
  const items = all.filter((e) => !groupOf(e))
  const homes = homesOf(all, links)
  // A person in a group takes nobody's gear along: what is not in the group stands on its own.
  for (const [id, home] of [...homes]) if (groupOf(all.find((e) => e.id === id)!) || !items.some((e) => e.id === home)) homes.delete(id)
  const persons = items.filter((e) => e.kind === 'person')
  const kit = all.find((e) => e.kind === 'drums')
  const kitBlock = kit ? blocks.find((b) => b.members.includes(kit)) : undefined
  const drummer = kit && !kitBlock ? homes.get(kit.id) : undefined
  const stageBlocks = blocks.filter((b) => b.zone === 'stage')
  const unitIds = [...persons.filter((p) => p.id !== drummer).map((p) => p.id), ...stageBlocks.map((b) => b.id)]
  const front = (order ?? unitIds).filter((id) => unitIds.includes(id))
  for (const id of unitIds) if (!front.includes(id)) front.push(id)
  const widthOf = (id: string) => stageBlocks.find((b) => b.id === id)?.w ?? 1

  const positions: Record<string, StagePoint> = {}
  const neighbours = (id: string) => links.flatMap((l) => (l.from.equipmentId === id ? [l.to.equipmentId] : l.to.equipmentId === id ? [l.from.equipmentId] : []))
  const placedX = (id: string) => neighbours(id).flatMap((n) => (positions[n] ? [positions[n]!.x] : []))
  const placedY = (id: string) => neighbours(id).flatMap((n) => (positions[n] ? [positions[n]!.y] : []))
  const columnOf = (personId: string) =>
    items
      .filter((e) => homes.get(e.id) === personId && zoneOf(e.kind) === 'stage')
      .sort((a, b) => COLUMN_ORDER.indexOf(a.kind) - COLUMN_ORDER.indexOf(b.kind) || a.id.localeCompare(b.id))

  // The front row: columns and stage groups side by side around the middle.
  const totalCols = front.reduce((n, id) => n + widthOf(id), 0)
  const colX = (i: number) => Math.round(centerX + (i - (totalCols - 1) / 2) * colW)
  const backBlocks = blocks.filter((b) => b.zone === 'back')
  const backRowsOwn = Math.max(1, ...backBlocks.map((b) => b.h))
  const backRows = backRowsOwn + (drummer ? 1 : 0)
  const backBottom = top + (backRows - 1) * rowH
  const stageTop = backBottom + rowH + zoneGap
  // Stage gear of nobody in particular: the band's tablets and the like in a row behind the
  // players, near the back they are mostly wired to; wedges and mics at the front edge.
  const loose = items.filter((e) => zoneOf(e.kind) === 'stage' && e.kind !== 'person' && !homes.has(e.id))
  const atFront = (e: Item) => e.kind === 'wedge' || e.kind === 'microphone'
  const behind = loose.filter((e) => !atFront(e))
  const playersY = behind.length > 0 ? stageTop + rowH : stageTop
  let stageBottom = playersY
  let col = 0
  for (const id of front) {
    const block = stageBlocks.find((b) => b.id === id)
    if (block) {
      placeBlock(block, (colX(col) + colX(col + block.w - 1)) / 2, playersY, positions)
      stageBottom = Math.max(stageBottom, playersY + (block.h - 1) * rowH)
    } else {
      positions[id] = { x: colX(col), y: playersY }
      for (const [j, e] of columnOf(id).entries()) positions[e.id] = { x: colX(col), y: playersY + (j + 1) * rowH }
      stageBottom = Math.max(stageBottom, playersY + columnOf(id).length * rowH)
    }
    col += widthOf(id)
  }
  // In the gaps between the columns, so their cables run between the players.
  for (const [id, x] of packRow(behind.map((e, i) => ({ id: e.id, x: colX(i) + colW / 2 })))) positions[id] = { x, y: stageTop }
  const inFront = loose.filter(atFront)
  if (inFront.length > 0) {
    stageBottom += rowH
    for (const [id, x] of packRow(inFront.map((e) => ({ id: e.id, x: mean(placedX(e.id), centerX) })))) positions[id] = { x, y: stageBottom }
  }

  // The back: the kit in the middle, the mixer left of it, amps behind their player; groups as blocks.
  const back = items.filter((e) => zoneOf(e.kind) === 'back')
  const kitW = kitBlock?.w ?? 1
  const wantX = (e: Item): number => {
    if (e.kind === 'drums') return centerX
    if (e.kind === 'mixer' && kit) return centerX - ((kitW + 1) / 2) * colW
    const home = homes.get(e.id)
    if (home && positions[home]) return positions[home]!.x
    return mean(placedX(e.id), kit ? centerX + colW : centerX)
  }
  const blockWant = (b: Block) => (b === kitBlock ? centerX : mean(b.members.flatMap((m) => placedX(m.id)), centerX))
  const backRow = packRow([...back.map((e) => ({ id: e.id, x: wantX(e) })), ...backBlocks.map((b) => ({ id: b.id, x: blockWant(b), w: b.w }))])
  for (const [id, x] of backRow) {
    const block = backBlocks.find((b) => b.id === id)
    if (block) placeBlock(block, x, top, positions)
    else positions[id] = { x, y: top }
  }
  // The drummer and their gear in front of the kit.
  if (drummer) {
    const row = [drummer, ...items.filter((e) => homes.get(e.id) === drummer && zoneOf(e.kind) === 'stage').map((e) => e.id)]
    const kitX = positions[kit!.id]!.x
    for (const [id, x] of packRow(row.map((id, i) => ({ id, x: kitX + i * colW })))) positions[id] = { x, y: top + backRowsOwn * rowH }
  }

  // Bounds of the stage so far.
  const stageXs = Object.values(positions).map((p) => p.x)
  const left = Math.min(centerX, ...stageXs) - LAYOUT.boxW / 2 - PAD
  const right = Math.max(centerX, ...stageXs) + LAYOUT.boxW / 2 + PAD

  // The rack beside the stage, in the order of what it is wired to, top to bottom; groups as blocks.
  const rack = items.filter((e) => zoneOf(e.kind) === 'rack')
  const rackBlocks = blocks.filter((b) => b.zone === 'rack')
  const rackW = Math.max(1, ...rackBlocks.map((b) => b.w))
  const rackX = Math.round(right + zoneGap + LAYOUT.boxW / 2 + PAD + ((rackW - 1) / 2) * colW)
  const rackUnits = [
    ...rack.map((e) => ({ id: e.id, y: mean(placedY(e.id), top), h: 1 })),
    ...rackBlocks.map((b) => ({ id: b.id, y: mean(b.members.flatMap((m) => placedY(m.id)), top), h: b.h })),
  ].sort((a, b) => a.y - b.y || a.id.localeCompare(b.id))
  let rackY = top
  for (const u of rackUnits) {
    const block = rackBlocks.find((b) => b.id === u.id)
    if (block) placeBlock(block, rackX, rackY, positions)
    else positions[u.id] = { x: rackX, y: rackY }
    rackY += u.h * rowH
  }
  const rackBottom = rackY - rowH

  // The hall below the stage.
  const hall = items.filter((e) => zoneOf(e.kind) === 'hall')
  const hallBlocks = blocks.filter((b) => b.zone === 'hall')
  const hallY = stageBottom + rowH + zoneGap * 2
  const hallRow = packRow([
    ...hall.map((e) => ({ id: e.id, x: e.kind === 'hall' ? centerX : mean(placedX(e.id), centerX) })),
    ...hallBlocks.map((b) => ({ id: b.id, x: mean(b.members.flatMap((m) => placedX(m.id)), centerX), w: b.w })),
  ])
  for (const [id, x] of hallRow) {
    const block = hallBlocks.find((b) => b.id === id)
    if (block) placeBlock(block, x, hallY, positions)
    else positions[id] = { x, y: hallY }
  }
  const hallRows = Math.max(1, ...hallBlocks.map((b) => b.h))

  const half = LAYOUT.boxH / 2 + PAD
  const zones: StageZoneRect[] = [
    { zone: 'back', x: left, y: top - half, w: right - left, h: backBottom - top + 2 * half },
    { zone: 'stage', x: left, y: stageTop - half, w: right - left, h: stageBottom - stageTop + 2 * half },
  ]
  const rackHalfW = LAYOUT.boxW / 2 + PAD + ((rackW - 1) / 2) * colW
  if (rack.length + rackBlocks.length > 0) zones.push({ zone: 'rack', x: rackX - rackHalfW, y: top - half, w: 2 * rackHalfW, h: Math.max(stageBottom, rackBottom) - top + 2 * half })
  const hallIds = [...hall.map((e) => e.id), ...hallBlocks.flatMap((b) => b.members.map((m) => m.id))]
  const hallXs = hallIds.map((id) => positions[id]!.x)
  const hallLeft = Math.min(left, ...hallXs.map((x) => x - LAYOUT.boxW / 2 - PAD))
  const hallRight = Math.max(right, rack.length + rackBlocks.length > 0 ? rackX + rackHalfW : right, ...hallXs.map((x) => x + LAYOUT.boxW / 2 + PAD))
  zones.push({ zone: 'hall', x: hallLeft, y: hallY - half, w: hallRight - hallLeft, h: (hallRows - 1) * rowH + 2 * half })
  return { positions, zones }
}

/** Whether segments ab and cd cross (touching ends do not count). */
function segmentsCross(a: StagePoint, b: StagePoint, c: StagePoint, d: StagePoint): boolean {
  const side = (p: StagePoint, q: StagePoint, r: StagePoint) => Math.sign((q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x))
  const d1 = side(c, d, a)
  const d2 = side(c, d, b)
  const d3 = side(a, b, c)
  const d4 = side(a, b, d)
  return d1 * d2 < 0 && d3 * d4 < 0
}

/**
 * How a cable is drawn (#1122) - a choice of the device looking at the map: straight from box to
 * box, curved, right-angled, or right-angled with rounded corners. The map runs from the back (top)
 * to the hall (bottom), so curved and right-angled cables leave a box up or down; boxes side by side
 * in one row are joined sideways.
 */
export const CABLE_SHAPES = ['straight', 'curved', 'angular', 'rounded'] as const
export type CableShape = (typeof CABLE_SHAPES)[number]

export interface CableRoute {
  /** SVG path data. */
  d: string
  /** The way as straight pieces - crossings and boxes are counted on it. */
  points: StagePoint[]
  /** Where the cable's label sits. */
  label: StagePoint
}

/** A small offset per cable, so right-angled cables between the same rows don't run on top of each other. */
function lane(id: string | undefined): number {
  let h = 0
  for (const c of id ?? '') h = (h * 31 + c.charCodeAt(0)) | 0
  return ((Math.abs(h) % 5) - 2) * 8
}

const fmt = (p: StagePoint) => `${Math.round(p.x * 10) / 10} ${Math.round(p.y * 10) / 10}`

/** The way of one cable from `a` to `b` in `shape`. */
export function cableRoute(a: StagePoint, b: StagePoint, shape: CableShape, id?: string): CableRoute {
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
  if (shape === 'straight' || (a.x === b.x && a.y === b.y)) return { d: `M ${fmt(a)} L ${fmt(b)}`, points: [a, b], label: mid }
  // Side by side in a row: sideways; otherwise up or down.
  const sideways = Math.abs(b.y - a.y) < LAYOUT.boxH
  if (shape === 'curved') {
    const c1 = sideways ? { x: mid.x, y: a.y } : { x: a.x, y: mid.y }
    const c2 = sideways ? { x: mid.x, y: b.y } : { x: b.x, y: mid.y }
    const points: StagePoint[] = []
    for (let i = 0; i <= 12; i++) {
      const t = i / 12
      const u = 1 - t
      points.push({ x: u * u * u * a.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * b.x, y: u * u * u * a.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * b.y })
    }
    return { d: `M ${fmt(a)} C ${fmt(c1)} ${fmt(c2)} ${fmt(b)}`, points, label: mid }
  }
  const off = lane(id)
  const corners = sideways ? [{ x: mid.x + off, y: a.y }, { x: mid.x + off, y: b.y }] : [{ x: a.x, y: mid.y + off }, { x: b.x, y: mid.y + off }]
  const points = [a, ...corners, b]
  const label = { x: (corners[0]!.x + corners[1]!.x) / 2, y: (corners[0]!.y + corners[1]!.y) / 2 }
  if (shape === 'angular') return { d: `M ${points.map(fmt).join(' L ')}`, points, label }
  // Rounded: each corner cut by a quarter curve.
  let d = `M ${fmt(a)}`
  for (let i = 1; i < points.length - 1; i++) {
    const prev = points[i - 1]!
    const at = points[i]!
    const next = points[i + 1]!
    const r = Math.min(16, Math.hypot(at.x - prev.x, at.y - prev.y) / 2, Math.hypot(next.x - at.x, next.y - at.y) / 2)
    const toward = (from: StagePoint, to: StagePoint, len: number) => {
      const l = Math.hypot(to.x - from.x, to.y - from.y) || 1
      return { x: from.x + ((to.x - from.x) / l) * len, y: from.y + ((to.y - from.y) / l) * len }
    }
    d += ` L ${fmt(toward(at, prev, r))} Q ${fmt(at)} ${fmt(toward(at, next, r))}`
  }
  return { d: `${d} L ${fmt(b)}`, points, label }
}

/** Every cable's way, with the boxes at its ends. */
function routesOf(positions: Readonly<Record<string, StagePoint>>, links: readonly Link[], shape: CableShape) {
  return links.flatMap((l) => {
    const a = positions[l.from.equipmentId]
    const b = positions[l.to.equipmentId]
    if (!a || !b || l.from.equipmentId === l.to.equipmentId) return []
    const points = cableRoute(a, b, shape, l.id).points
    const xs = points.map((p) => p.x)
    const ys = points.map((p) => p.y)
    return [{ ends: [l.from.equipmentId, l.to.equipmentId], points, box: { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) } }]
  })
}

/** How many pairs of cables cross on the map, drawn in `shape` (straight: box centre to box centre). */
export function countCrossings(positions: Readonly<Record<string, StagePoint>>, links: readonly Link[], shape: CableShape = 'straight'): number {
  const routes = routesOf(positions, links, shape)
  let n = 0
  for (let i = 0; i < routes.length; i++)
    for (let j = i + 1; j < routes.length; j++) {
      const s = routes[i]!
      const t = routes[j]!
      if (s.ends.some((e) => t.ends.includes(e))) continue
      if (s.box.x1 < t.box.x0 || t.box.x1 < s.box.x0 || s.box.y1 < t.box.y0 || t.box.y1 < s.box.y0) continue
      const cross = s.points.some((p, k) => k > 0 && t.points.some((q, m) => m > 0 && segmentsCross(s.points[k - 1]!, p, t.points[m - 1]!, q)))
      if (cross) n++
    }
  return n
}

/** Box `p` overlaps a box at `q`. */
const overlaps = (p: StagePoint, q: StagePoint) => Math.abs(p.x - q.x) < LAYOUT.boxW + 10 && Math.abs(p.y - q.y) < LAYOUT.boxH + 10

/** The nearest free spot from `p`, sideways along its row. */
function freeSpot(p: StagePoint, taken: readonly StagePoint[]): StagePoint {
  for (let step = 0; step < 50; step++) {
    for (const dir of step === 0 ? [0] : [step, -step]) {
      const q = { x: p.x + dir * LAYOUT.colW, y: p.y }
      if (!taken.some((t) => overlaps(q, t))) return q
    }
  }
  return p
}

const permutations = <T>(xs: readonly T[]): T[][] => (xs.length <= 1 ? [[...xs]] : xs.flatMap((x, i) => permutations([...xs.slice(0, i), ...xs.slice(i + 1)]).map((rest) => [x, ...rest])))

const inGroup = (e: Item, groups: readonly GroupRef[]) => e.group !== undefined && groups.some((g) => g.id === e.group)

/** The persons and stage groups in the front row as they stand now, left to right (new ones last). */
function currentOrder(items: readonly Item[], setup: Pick<StageSetup, 'positions'>, groups: readonly GroupRef[]): string[] {
  const at = (id: string) => setup.positions[id]?.x ?? Number.POSITIVE_INFINITY
  return [
    ...items.filter((e) => e.kind === 'person' && !inGroup(e, groups)).map((p) => ({ id: p.id, x: at(p.id) })),
    ...groups
      .filter((g) => g.zone === 'stage' && items.some((e) => e.group === g.id))
      .map((g) => ({ id: g.id, x: mean(items.filter((e) => e.group === g.id).map((e) => at(e.id)), Number.POSITIVE_INFINITY) })),
  ]
    .sort((a, b) => a.x - b.x || a.id.localeCompare(b.id))
    .map((p) => p.id)
}

/** The layout's spots, pinned boxes kept and the others moved off them. */
function settle(layout: Record<string, StagePoint>, positions: Readonly<Record<string, StagePosition>>, ids: readonly string[]): Record<string, StagePosition> {
  const out: Record<string, StagePosition> = {}
  const taken: StagePoint[] = []
  for (const id of ids) {
    const p = positions[id]
    if (p?.pinned) {
      out[id] = { ...p }
      taken.push(p)
    }
  }
  for (const id of ids) {
    if (out[id]) continue
    const spot = freeSpot(layout[id] ?? { x: LAYOUT.centerX, y: LAYOUT.top }, taken)
    out[id] = spot
    taken.push(spot)
  }
  return out
}

/** Cables running through a box that is neither of their ends. */
function boxHits(positions: Readonly<Record<string, StagePoint>>, links: readonly Link[], shape: CableShape): number {
  const hw = LAYOUT.boxW / 2 - 4
  const hh = LAYOUT.boxH / 2 - 4
  // Liang-Barsky: does segment ab enter the box around c?
  const enters = (a: StagePoint, b: StagePoint, c: StagePoint) => {
    let t0 = 0
    let t1 = 1
    const dx = b.x - a.x
    const dy = b.y - a.y
    const clip = (p: number, q: number) => {
      if (p === 0) return q >= 0
      const r = q / p
      if (p < 0) t0 = Math.max(t0, r)
      else t1 = Math.min(t1, r)
      return t0 <= t1
    }
    return clip(-dx, a.x - (c.x - hw)) && clip(dx, c.x + hw - a.x) && clip(-dy, a.y - (c.y - hh)) && clip(dy, c.y + hh - a.y)
  }
  let n = 0
  for (const r of routesOf(positions, links, shape))
    for (const [id, c] of Object.entries(positions)) {
      if (r.ends.includes(id)) continue
      if (c.x + hw < r.box.x0 || c.x - hw > r.box.x1 || c.y + hh < r.box.y0 || c.y - hh > r.box.y1) continue
      if (r.points.some((p, k) => k > 0 && enters(r.points[k - 1]!, p, c))) n++
    }
  return n
}

/** What tidying weighs: a crossing far more than a cable through a box. */
const cost = (positions: Readonly<Record<string, StagePoint>>, links: readonly Link[], shape: CableShape) => countCrossings(positions, links, shape) * 10 + boxHits(positions, links, shape)

/**
 * The boxes free to go anywhere in their row (the band's gear - not a person's column, not the kit
 * and the mixer beside it, nothing pinned) tried on the half-column steps of their row (the rack: up
 * and down), kept where fewer cables cross or run through boxes.
 */
function refine(positions: Record<string, StagePosition>, items: readonly Item[], links: readonly Link[], homes: Map<string, string>, zones: readonly StageZoneRect[], shape: CableShape, groups: readonly GroupRef[]): Record<string, StagePosition> {
  const out = { ...positions }
  const kit = items.some((e) => e.kind === 'drums')
  const movable = items.filter((e) => !out[e.id]?.pinned && !inGroup(e, groups) && e.kind !== 'person' && !homes.has(e.id) && e.kind !== 'drums' && !(kit && e.kind === 'mixer') && e.kind !== 'hall')
  let best = cost(out, links, shape)
  // Inside a group: members swap places where fewer cables cross or run through boxes.
  for (const g of groups) {
    const members = items.filter((e) => e.group === g.id && !out[e.id]?.pinned)
    for (let i = 0; i < members.length; i++)
      for (let j = i + 1; j < members.length; j++) {
        const a = members[i]!.id
        const b = members[j]!.id
        const pa = out[a]!
        out[a] = out[b]!
        out[b] = pa
        const c = cost(out, links, shape)
        if (c < best) best = c
        else {
          out[b] = out[a]!
          out[a] = pa
        }
      }
  }
  for (let pass = 0; pass < 6 && best > 0; pass++) {
    let improved = false
    for (const e of movable) {
      const cur = out[e.id]!
      const vertical = zoneOf(e.kind) === 'rack'
      for (let k = -8; k <= 8; k++) {
        if (k === 0) continue
        const cand = vertical ? { x: cur.x, y: cur.y + k * LAYOUT.rowH } : { x: cur.x + (k * LAYOUT.colW) / 2, y: cur.y }
        // Never out of its zone.
        const zone = zones.find((z) => z.zone === zoneOf(e.kind))
        if (zone && (cand.x - LAYOUT.boxW / 2 < zone.x || cand.x + LAYOUT.boxW / 2 > zone.x + zone.w || cand.y - LAYOUT.boxH / 2 < zone.y || cand.y + LAYOUT.boxH / 2 > zone.y + zone.h)) continue
        if (Object.entries(out).some(([id, p]) => id !== e.id && overlaps(cand, p))) continue
        out[e.id] = cand
        const c = cost(out, links, shape)
        if (c < best) {
          best = c
          improved = true
          break
        }
        out[e.id] = cur
      }
    }
    if (!improved) break
  }
  return out
}

/**
 * "Aufräumen": every box on the stage of `setup` not pinned to the spot its zone gives it, the front
 * row in the order with the fewest crossing cables (every order up to 7 persons, else neighbours
 * swapped while it helps), then the band's gear moved along its row where that uncrosses more.
 * Pinned boxes stay; ties keep the order the persons stand in now.
 */
export function tidyStage(equipment: readonly Item[], setup: Pick<StageSetup, 'positions' | 'links'>, shape: CableShape = 'straight', groups: readonly GroupRef[] = []): { positions: Record<string, StagePosition>; before: number; after: number } {
  const items = equipment.filter((e) => setup.positions[e.id])
  const ids = items.map((e) => e.id)
  const links = setup.links.filter((l) => setup.positions[l.from.equipmentId] && setup.positions[l.to.equipmentId])
  const before = countCrossings(setup.positions, links, shape)
  const start = currentOrder(items, setup, groups)
  // Cables through boxes are only weighed for an order that crosses no more than the best so far.
  let bestCrossings = Number.POSITIVE_INFINITY
  const tryOrder = (order: readonly string[]) => {
    const positions = settle(layoutStage(items, links, order, groups).positions, setup.positions, ids)
    const crossings = countCrossings(positions, links, shape)
    if (crossings > bestCrossings) return { positions, cost: Number.POSITIVE_INFINITY }
    bestCrossings = crossings
    return { positions, cost: crossings * 10 + boxHits(positions, links, shape) }
  }
  let best = { order: start, ...tryOrder(start) }
  if (start.length <= 7) {
    for (const order of permutations(start)) {
      const r = tryOrder(order)
      if (r.cost < best.cost) best = { order, ...r }
    }
  } else {
    for (let improved = true; improved; ) {
      improved = false
      for (let i = 0; i + 1 < best.order.length; i++) {
        const order = [...best.order]
        ;[order[i], order[i + 1]] = [order[i + 1]!, order[i]!]
        const r = tryOrder(order)
        if (r.cost < best.cost) {
          best = { order, ...r }
          improved = true
        }
      }
    }
  }
  const positions = refine(best.positions, items, links, homesOf(items, links), layoutStage(items, links, best.order, groups).zones, shape, groups)
  return { positions, before, after: countCrossings(positions, links, shape) }
}

/**
 * Where new equipment lands (#749): the spot its zone gives it - by its person where it has one -
 * else the nearest free one in that row. Nothing else on the map moves.
 */
export function placeNew(equipment: readonly Item[], setup: Pick<StageSetup, 'positions' | 'links'>, id: string, groups: readonly GroupRef[] = []): StagePoint {
  const items = equipment.filter((e) => setup.positions[e.id] || e.id === id)
  const links = setup.links.filter((l) => [l.from.equipmentId, l.to.equipmentId].every((x) => x === id || setup.positions[x]))
  const layout = layoutStage(items, links, currentOrder(items, setup, groups), groups).positions
  let spot = layout[id] ?? { x: LAYOUT.centerX, y: LAYOUT.top }
  const item = items.find((e) => e.id === id)
  // In its group's box where the group stands now.
  const mate = item && inGroup(item, groups) ? items.find((e) => e.id !== id && e.group === item.group && setup.positions[e.id] && layout[e.id]) : undefined
  // By its person where they stand now, not where a tidy map would have them.
  const home = mate ? undefined : homesOf(items, links).get(id)
  const at = home ? setup.positions[home] : undefined
  if (mate) spot = { x: setup.positions[mate.id]!.x + spot.x - layout[mate.id]!.x, y: setup.positions[mate.id]!.y + spot.y - layout[mate.id]!.y }
  else if (at && home && layout[home] && item) spot = { x: at.x + spot.x - layout[home]!.x, y: zoneOf(item.kind) === 'back' ? spot.y : at.y + spot.y - layout[home]!.y }
  return freeSpot(
    spot,
    Object.entries(setup.positions).flatMap(([k, p]) => (k === id ? [] : [p])),
  )
}

/** The zones to draw behind the boxes, for the map as it stands. */
export function stageZones(equipment: readonly Item[], setup: Pick<StageSetup, 'positions' | 'links'>, groups: readonly GroupRef[] = []): StageZoneRect[] {
  const items = equipment.filter((e) => setup.positions[e.id])
  return layoutStage(items, setup.links, currentOrder(items, setup, groups), groups).zones
}

export interface StageRect {
  x: number
  y: number
  w: number
  h: number
}

/** Room around a group's members, and above them for its name. */
export const GROUP_FRAME = { pad: 18, label: 34 } as const

/**
 * The frame of a group box (Marco, 2026-12-09): around its members, with room for its name on top;
 * an empty group one box in size where it was put (`at`). Null: empty and never put on this setup.
 */
export function groupFrame(members: readonly StagePoint[], at?: StagePoint): StageRect | null {
  const { boxW, boxH } = LAYOUT
  const { pad, label } = GROUP_FRAME
  if (members.length === 0) return at ? { x: at.x - boxW / 2 - pad, y: at.y - boxH / 2 - pad - label, w: boxW + 2 * pad, h: boxH + 2 * pad + label } : null
  const x0 = Math.min(...members.map((p) => p.x)) - boxW / 2 - pad
  const x1 = Math.max(...members.map((p) => p.x)) + boxW / 2 + pad
  const y0 = Math.min(...members.map((p) => p.y)) - boxH / 2 - pad - label
  const y1 = Math.max(...members.map((p) => p.y)) + boxH / 2 + pad
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
}

/**
 * Where a new, empty group box goes: the free spot nearest `want` whose frame overlaps no box and no other
 * frame - so its name strip is never hidden under a box - and, given `within` (its zone), inside it while
 * it has room. Searched on a grid around `want`; `want` itself when nothing is free nearby.
 */
export function freeGroupSpot(want: StagePoint, boxes: readonly StagePoint[], frames: readonly StageRect[], within?: StageRect): StagePoint {
  const { boxW, boxH } = LAYOUT
  const gap = 12
  const hits = (a: StageRect, b: StageRect) => a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap
  const taken = [...boxes.map((p) => ({ x: p.x - boxW / 2, y: p.y - boxH / 2, w: boxW, h: boxH })), ...frames]
  const step = 40
  const spots: StagePoint[] = []
  for (let dy = -12; dy <= 12; dy++) for (let dx = -12; dx <= 12; dx++) spots.push({ x: want.x + dx * step, y: want.y + dy * step })
  spots.sort((a, b) => Math.hypot(a.x - want.x, a.y - want.y) - Math.hypot(b.x - want.x, b.y - want.y))
  const inside = (f: StageRect) => !within || (f.x >= within.x && f.y >= within.y && f.x + f.w <= within.x + within.w && f.y + f.h <= within.y + within.h)
  const free = (p: StagePoint) => !taken.some((t) => hits(groupFrame([], p)!, t))
  // A full zone: rather outside it than over a box.
  return spots.find((p) => free(p) && inside(groupFrame([], p)!)) ?? spots.find(free) ?? want
}

/** The group a box dropped at `p` lands in: the smallest frame around `p` - null outside every one. */
export function groupAt(p: StagePoint, frames: readonly { id: string; rect: StageRect }[]): string | null {
  const inside = frames.filter((f) => p.x >= f.rect.x && p.x <= f.rect.x + f.rect.w && p.y >= f.rect.y && p.y <= f.rect.y + f.rect.h)
  inside.sort((a, b) => a.rect.w * a.rect.h - b.rect.w * b.rect.h)
  return inside[0]?.id ?? null
}
