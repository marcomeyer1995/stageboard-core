import { sharedAudioClock } from './audioClock'
import { driftRate, RATE_STEP } from './driftCorrection'
import { sourceOutput } from './audioMix'
import type { LevelPoint } from './playbackCues'
import { scheduleTrackLevel } from './trackLevel'
import { setStretchActive, setStretchRate, stretchChain } from './mixStretch'
import { getSharedAudioContext } from './sharedAudioContext'
import { getTrack } from './songVariantsDb'
import { openTrackStream, type TrackStream } from './trackStream'
import { equalPowerCurve, JUMP_COMMIT_S, JUMP_PREROLL_S, jumpCrossfadeMs, type TrackJump } from './webAudioTrackEngine'

/**
 * Stems played together, live mixed on this device (docs/22 §3, Solo practice). Every stem is
 * streamed and decoded piece by piece (trackStream.ts, as the Gig's Web Audio track engine does),
 * and all of them are scheduled against one shared start on the click's AudioContext - so they
 * stay sample-exactly together, which separate `<audio>` elements (each with its own 0-620 ms
 * start stall, docs/19) could not. Each stem has its own gain node (level, Stumm, Solo); their sum
 * goes through "Mein Mix"'s track slider (audioMix.ts).
 *
 * A stem that can't be streamed on this device is decoded whole (`decodeAudioData`) - several
 * minutes of float audio per stem, so only as a fallback.
 */

/** How far ahead a start is scheduled - every stem's first piece must be decoded by then. */
const LEAD_S = 0.4
/** Decoded audio is scheduled this far ahead of what plays. */
const AHEAD_S = 4
/** Decoded pieces are joined to about this length before scheduling. */
const CHUNK_S = 0.5
/** A position error above this (seek, pause/resume, a stalled tab) restarts the stems at the
 * right position - confirmed by two readings in a row, as in webAudioTrackEngine.ts. */
const RESCHEDULE_ERROR_S = 0.08
const RESCHEDULE_CONFIRMATIONS = 2
/** Before a run is heard its start can still move without a sound: the audio clock's smoother is
 * fresh at every Play (audioClock.ts) and on the Fire reads up to one 64 ms step behind at first,
 * so the stems started up to ~55 ms early and stayed there - below RESCHEDULE_ERROR_S (measured
 * against the click with the reference song, 2026-11-04). In the lead before the first note the
 * clock has caught up; a start this far off is placed again, once. */
const PRE_START_ERROR_S = 0.015
/** Short fades so a start mid-file, a stop or a gain change never cracks. */
const FADE_S = 0.02
const MIN_SYNC_INTERVAL_MS = 40
/** The first seconds of every stem, decoded while loading - so Play from the start doesn't wait
 * for 4-7 decoders to open and seek: on the Fire the first 60-120 ms of the song were cut off
 * without it (2026-10-15). Same as the Gig engine's head (webAudioTrackEngine.ts). */
const HEAD_S = 1.5

interface Piece {
  buffer: AudioBuffer
  timestamp: number
}

type Source = { kind: 'stream'; stream: TrackStream; head: Piece | null } | { kind: 'buffer'; buffer: AudioBuffer }

interface Loaded {
  /** variantId + the stems' ids - what `loadStems` was called with. */
  key: string
  stems: Map<string, Source>
  durationS: number
  gains: Map<string, GainNode>
  bus: GainNode
  /** Whether the bus goes through the mix stretch (#683) or straight out. */
  stretched: boolean
}

interface Layer {
  nodes: Set<AudioBufferSourceNode>
  scheduledUntil: number
  feeder: { cancelled: boolean }
}

/** song position → audio time from `anchorPos` on, at `rate` song seconds per audio second. */
interface Segment {
  anchorTime: number
  anchorPos: number
  rate: number
}

/** One start of all stems: song position `startPos` plays at audio time `startTime`, and from there
 * on through `segs` - a new rate (drift, docs/29 §5.5) applies from where no stem has scheduled yet,
 * so what is scheduled keeps its rate and stays gapless. Each stem plays through its own fade
 * (sources → fade → the stem's gain → bus), so a restart crossfades while the stem gains stay put. */
interface Run {
  key: string
  startTime: number
  startPos: number
  /** The run's speed (#683) - its segments play at it times the drift correction. */
  rate: number
  segs: Segment[]
  fades: GainNode[]
  layers: Layer[]
  /** Set when this run is a section jump's target (#479): it comes in at the boundary, crossfaded. */
  jump: { id: number; startsAt: number; crossfadeS: number } | null
  /** Placed again before it was heard (PRE_START_ERROR_S) - only once per start. */
  settled: boolean
}

let loaded: Loaded | null = null
let loading: { key: string; cancelled: boolean } | null = null
let run: Run | null = null
let gainsWanted = new Map<string, number>()
/** The track's level over the song from its playback cues (#485) - on the bus, after the stems'
 * own gains, so Stumm/Solo and the cues never fight. Empty: as uploaded. */
let levelCurve: readonly LevelPoint[] = []
let lastSyncAt = -Infinity
let suspect = 0
let preStartSuspect = 0
const clock = sharedAudioClock

/** What the engine did, for measuring over USB (window.__sbStems). */
const stats = {
  loadMs: null as number | null,
  kinds: [] as string[],
  starts: 0,
  late: 0,
  reschedules: 0,
  /** Starts placed again before they were heard (PRE_START_ERROR_S). */
  startFixes: 0,
  /** Section jumps (#479) taken over seamlessly. */
  jumps: 0,
  /** The rate the stems play at (drift, docs/29 §5.5). */
  rate: 1,
  lastErrorMs: 0,
}
if (typeof window !== 'undefined') (window as unknown as { __sbStems: typeof stats }).__sbStems = stats

function stemKey(variantId: string, trackIds: readonly string[]): string {
  return `${variantId}:${[...trackIds].sort().join(',')}`
}

function dispose(l: Loaded): void {
  for (const source of l.stems.values()) if (source.kind === 'stream') source.stream.dispose()
  l.bus.disconnect()
}

/**
 * Makes these stems the ones to play; resolves `true` once all of them are ready. Loading the same
 * set again is free. Fetches each stem from the Host on first use (then cached locally).
 */
export async function loadStems(variantId: string, trackIds: readonly string[]): Promise<boolean> {
  const key = stemKey(variantId, trackIds)
  if (loaded?.key === key) return true
  if (loading?.key === key) {
    while (loading?.key === key) await new Promise((resolve) => setTimeout(resolve, 50))
    return loaded?.key === key
  }
  if (loading) loading.cancelled = true
  const job = { key, cancelled: false }
  loading = job
  const started = performance.now()
  const ctx = getSharedAudioContext()
  const stems = new Map<string, Source>()
  const disposeAll = () => {
    for (const source of stems.values()) if (source.kind === 'stream') source.stream.dispose()
  }
  try {
    // One after the other - in parallel, decoders slowed each other down (webAudioTrackEngine.ts).
    for (const trackId of trackIds) {
      const blob = await getTrack(variantId, trackId)
      if (job.cancelled) break
      if (!blob) throw new Error(`Spur ${trackId} nicht gefunden`)
      const stream = await openTrackStream(blob)
      if (stream) stems.set(trackId, { kind: 'stream', stream, head: await decodeHead(ctx, stream, job) })
      else
        stems.set(trackId, {
          kind: 'buffer',
          buffer: await ctx.decodeAudioData(await blob.arrayBuffer()),
        })
      if (job.cancelled) break
    }
    if (job.cancelled) {
      disposeAll()
      return false
    }
  } catch {
    disposeAll()
    if (loading === job) loading = null
    return false
  }
  stopRun()
  if (loaded) dispose(loaded)
  const bus = ctx.createGain()
  const gains = new Map<string, GainNode>()
  for (const trackId of trackIds) {
    const gain = ctx.createGain()
    gain.gain.value = gainsWanted.get(trackId) ?? 1
    gain.connect(bus)
    gains.set(trackId, gain)
  }
  const durations = [...stems.values()].map((s) => (s.kind === 'stream' ? s.stream.durationS : s.buffer.duration))
  loaded = { key, stems, durationS: Math.max(0, ...durations), gains, bus, stretched: false }
  routeBus(ctx, loaded, stretchWanted)
  stats.loadMs = Math.round(performance.now() - started)
  stats.kinds = [...stems.values()].map((s) => s.kind)
  if (loading === job) loading = null
  return true
}

/** Whether the mix should go through the stretch (#683) - set by the Solo driver while a slowed
 * trainer session runs. Off, or without a loaded stretcher, the bus goes straight out. */
let stretchWanted = false

function routeBus(ctx: AudioContext, l: Loaded, wanted: boolean): void {
  const chain = wanted ? stretchChain() : null
  l.bus.disconnect()
  if (chain) {
    l.bus.connect(chain.input)
    chain.output.disconnect()
    chain.output.connect(sourceOutput('track', ctx))
  } else l.bus.connect(sourceOutput('track', ctx))
  l.stretched = chain !== null
  setStretchActive(l.stretched)
}

export function setStemsStretched(on: boolean): void {
  stretchWanted = on
  if (loaded && (on && stretchChain() !== null) !== loaded.stretched) routeBus(getSharedAudioContext(), loaded, on)
}

/** Whether the mix plays through the stretch right now - its latency then counts. */
export function stemsStretched(): boolean {
  return loaded?.stretched ?? false
}

export function unloadStems(): void {
  if (loading) loading.cancelled = true
  loading = null
  stopRun()
  if (loaded?.stretched) setStretchActive(false)
  if (loaded) dispose(loaded)
  loaded = null
}

/** Each stem's gain (level, 0 when muted or another stem is soloed) - applied at once, also mid-song. */
/** Sets the level curve of the song playing (or about to) - called by the Solo driver. */
export function setStemLevelCurve(curve: readonly LevelPoint[]): void {
  levelCurve = curve
}

export function setStemGains(gains: ReadonlyMap<string, number>): void {
  gainsWanted = new Map(gains)
  if (!loaded) return
  const ctx = getSharedAudioContext()
  for (const [trackId, gain] of loaded.gains) gain.gain.setTargetAtTime(gainsWanted.get(trackId) ?? 1, ctx.currentTime, FADE_S)
}

/** Ends the run at `at` - with `crossfadeS` down the equal-power curve under a jump's target. */
function stopRun(at?: number, crossfadeS?: number): void {
  if (!run) return
  const ctx = getSharedAudioContext()
  const t = Math.max(at ?? 0, ctx.currentTime)
  const length = crossfadeS ?? FADE_S
  for (const fade of run.fades) {
    if (crossfadeS) fade.gain.setValueCurveAtTime(equalPowerCurve(false), t, crossfadeS)
    else fade.gain.setTargetAtTime(0, t, FADE_S / 3)
  }
  for (const layer of run.layers) {
    // Already scheduled seconds ahead (AHEAD_S) - enough for any crossfade.
    layer.feeder.cancelled = true
    for (const node of layer.nodes) node.stop(t + length)
  }
  const fades = run.fades
  setTimeout(() => fades.forEach((fade) => fade.disconnect()), (t - ctx.currentTime + length * 4) * 1000 + 50)
  run = null
}

function join(ctx: AudioContext, pieces: Piece[]): Piece {
  if (pieces.length === 1) return pieces[0]
  const first = pieces[0].buffer
  const length = pieces.reduce((sum, piece) => sum + piece.buffer.length, 0)
  const joined = ctx.createBuffer(first.numberOfChannels, length, first.sampleRate)
  for (let channel = 0; channel < first.numberOfChannels; channel++) {
    let offset = 0
    for (const { buffer } of pieces) {
      joined.copyToChannel(buffer.getChannelData(Math.min(channel, buffer.numberOfChannels - 1)), channel, offset)
      offset += buffer.length
    }
  }
  return { buffer: joined, timestamp: pieces[0].timestamp }
}

function segAtPos(r: Run, pos: number): Segment {
  let seg = r.segs[0]!
  for (const s of r.segs) if (s.anchorPos <= pos) seg = s
  return seg
}

/** Audio time at which song position `pos` plays. */
function timeOf(r: Run, pos: number): number {
  const seg = segAtPos(r, pos)
  return seg.anchorTime + (pos - seg.anchorPos) / seg.rate
}

/** Song position playing at audio time `t`. */
function posAt(r: Run, t: number): number {
  let seg = r.segs[0]!
  for (const s of r.segs) if (s.anchorTime <= t) seg = s
  return seg.anchorPos + (t - seg.anchorTime) * seg.rate
}

function schedule(ctx: AudioContext, r: Run, layer: Layer, out: AudioNode, piece: Piece): void {
  const { buffer, timestamp } = piece
  let offset = Math.max(0, layer.scheduledUntil - timestamp)
  if (offset >= buffer.duration) return
  const rate = segAtPos(r, timestamp + offset).rate
  let when = timeOf(r, timestamp + offset)
  const earliest = ctx.currentTime + 0.01
  if (when < earliest) {
    stats.late++
    offset += (earliest - when) * rate
    when = earliest
    if (offset >= buffer.duration) {
      layer.scheduledUntil = timestamp + buffer.duration
      return
    }
  }
  const node = ctx.createBufferSource()
  node.buffer = buffer
  node.playbackRate.value = rate
  node.connect(out)
  node.onended = () => layer.nodes.delete(node)
  node.start(when, offset)
  layer.nodes.add(node)
  layer.scheduledUntil = timestamp + buffer.duration
}

/** Decodes the first HEAD_S of a stem. */
async function decodeHead(ctx: AudioContext, stream: TrackStream, job: { cancelled: boolean }): Promise<Piece | null> {
  const pieces: Piece[] = []
  let length = 0
  const iterator = stream.buffers(0)
  try {
    for await (const piece of iterator) {
      if (job.cancelled) return null
      pieces.push(piece)
      length += piece.buffer.duration
      if (length >= HEAD_S) break
    }
  } finally {
    await iterator.return(undefined)
  }
  return pieces.length ? join(ctx, pieces) : null
}

async function feed(ctx: AudioContext, r: Run, layer: Layer, out: AudioNode, stream: TrackStream): Promise<void> {
  const iterator = stream.buffers(layer.scheduledUntil)
  let pending: Piece[] = []
  let pendingLength = 0
  const flush = () => {
    if (!pending.length) return
    schedule(ctx, r, layer, out, join(ctx, pending))
    pending = []
    pendingLength = 0
  }
  try {
    for await (const piece of iterator) {
      if (layer.feeder.cancelled) return
      const last = pending[pending.length - 1]
      if (last && Math.abs(last.timestamp + last.buffer.duration - piece.timestamp) > 1 / piece.buffer.sampleRate) flush()
      pending.push(piece)
      pendingLength += piece.buffer.duration
      if (pendingLength < CHUNK_S) continue
      flush()
      const playing = () => posAt(r, ctx.currentTime)
      while (!layer.feeder.cancelled && layer.scheduledUntil - playing() > AHEAD_S) await new Promise((resolve) => setTimeout(resolve, 200))
      if (layer.feeder.cancelled) return
    }
    flush()
  } finally {
    await iterator.return(undefined)
  }
}

/** Starts every stem so that song position `pos` plays at audio time `when`, at `rate` (#683) -
 * with `crossfadeS` up the equal-power curve while the run before goes down it (a section jump, #479). */
function startRun(ctx: AudioContext, l: Loaded, when: number, pos: number, crossfadeS?: number, rate = 1): void {
  const anchorPos = Math.max(0, pos)
  const anchorTime = when + Math.max(0, -pos) / rate
  if (anchorPos >= l.durationS) return
  const r: Run = { key: l.key, startTime: anchorTime, startPos: anchorPos, rate, segs: [{ anchorTime, anchorPos, rate: rate * driftRate(ctx, 0) }], fades: [], layers: [], jump: null, settled: false }
  if (l.stretched) setStretchRate(rate, when)
  run = r
  stats.starts++
  for (const [trackId, source] of l.stems) {
    const fade = ctx.createGain()
    if (crossfadeS) {
      fade.gain.setValueAtTime(0, anchorTime)
      fade.gain.setValueCurveAtTime(equalPowerCurve(true), anchorTime, crossfadeS)
    } else {
      // Fade in only when entering mid-song - a start at 0 begins with the song's own lead-in.
      fade.gain.setValueAtTime(anchorPos > 0 ? 0 : 1, anchorTime)
      if (anchorPos > 0) fade.gain.setTargetAtTime(1, anchorTime, FADE_S / 3)
    }
    fade.connect(l.gains.get(trackId)!)
    r.fades.push(fade)
    const layer: Layer = {
      nodes: new Set(),
      scheduledUntil: anchorPos,
      feeder: { cancelled: false },
    }
    r.layers.push(layer)
    if (source.kind === 'buffer') schedule(ctx, r, layer, fade, { buffer: source.buffer, timestamp: 0 })
    else {
      // From the decoded head where it reaches, then streamed on from its end.
      const head = source.head
      if (head && anchorPos < head.timestamp + head.buffer.duration - LEAD_S) schedule(ctx, r, layer, fade, head)
      void feed(ctx, r, layer, fade, source.stream).catch(() => {})
    }
  }
}

/** A speed that differs from the run's this long is a real change (the trainer started or
 * stopped), not the moment between a speed-changing jump and the clock folding it (#683). */
const RATE_CHANGE_CONFIRM_MS = 300
let rateMismatchSince: number | null = null

/**
 * Called every frame while stems should play. `elapsedNow` reads the song time (null = stopped),
 * `jumpNow` a queued section jump (#479), `rateNow` the song's speed (#683, Solo's loop trainer).
 * Returns whether the browser still blocks audio (needs a tap).
 */
export function syncStems(
  elapsedNow: () => number | null,
  shouldPlay: boolean,
  jumpNow: () => TrackJump | null = () => null,
  rateNow: () => number = () => 1,
): { blocked: boolean } {
  const ctx = getSharedAudioContext()
  if (!shouldPlay || !loaded) {
    stopRun()
    lastSyncAt = -Infinity
    suspect = 0
    preStartSuspect = 0
    return { blocked: false }
  }
  if (ctx.state !== 'running') {
    void ctx.resume()
    return { blocked: ctx.state === 'suspended' }
  }
  const wall = performance.now()
  if (run && wall - lastSyncAt < MIN_SYNC_INTERVAL_MS) return { blocked: false }
  lastSyncAt = wall
  const elapsedMs = elapsedNow()
  const now = clock.now(ctx)
  if (elapsedMs === null) {
    stopRun()
    return { blocked: false }
  }
  const songNow = elapsedMs / 1000
  const rate = rateNow()
  scheduleTrackLevel(loaded.bus.gain, ctx, now, songNow, levelCurve)
  if (run && run.key !== loaded.key) stopRun()
  if (!run) {
    if (songNow < -LEAD_S * 4) return { blocked: false }
    startFresh(ctx, loaded, now, songNow, rate)
    return { blocked: false }
  }
  // A section jump (#479), as in the Gig's track engine: the target comes in at the boundary, the
  // running stems fade out under it - taken over once it can't be called off any more, early enough
  // for the target to be decoded.
  const jump = jumpNow()
  if (run.jump && now < run.jump.startsAt && (!jump || jump.id !== run.jump.id)) {
    // Called off before it happened: back to the song as it runs (a short restart).
    stopRun()
    return { blocked: false }
  }
  if (jump && run.jump?.id !== jump.id && (run.jump === null || now >= run.jump.startsAt)) {
    const boundaryAt = timeOf(run, jump.boundaryMs / 1000)
    if (boundaryAt - now > LEAD_S && boundaryAt - now <= JUMP_COMMIT_S) {
      const fadeAt = boundaryAt - JUMP_PREROLL_S
      const crossfadeS = jumpCrossfadeMs() / 1000
      // The loop trainer's next pass may run at another speed (#683).
      const nextRate = jump.rate ?? run.rate
      stopRun(fadeAt, crossfadeS)
      startRun(ctx, loaded, fadeAt, jump.toMs / 1000 - JUMP_PREROLL_S * nextRate, crossfadeS, nextRate)
      const started = run as Run | null
      if (started) started.jump = { id: jump.id, startsAt: fadeAt, crossfadeS }
      stats.jumps++
      return { blocked: false }
    }
  }
  // Until a jump's target has come in and the song clock reads the target too, the two disagree.
  if (run.jump && now < run.jump.startsAt + JUMP_PREROLL_S + run.jump.crossfadeS) return { blocked: false }

  // Another speed (#683): restart at it - once it held for a moment.
  if (Math.abs(rate - run.rate) > 1e-6) {
    rateMismatchSince ??= wall
    if (wall - rateMismatchSince >= RATE_CHANGE_CONFIRM_MS) {
      rateMismatchSince = null
      stats.reschedules++
      const at = now + LEAD_S
      stopRun(at)
      startRun(ctx, loaded, at, songNow + LEAD_S * rate, undefined, rate)
    }
    return { blocked: false }
  }
  rateMismatchSince = null
  // Before the start: where the song will be then - at the run's speed (at 50 % the 0.4 s lead is
  // 0.2 s of song; taken as 0.4 s it read 150 ms off and restarted every 300 ms, 2026-12-08).
  const errorS = now < run.startTime ? run.startPos - (songNow + (run.startTime - now) * run.rate) : posAt(run, now) - songNow
  stats.lastErrorMs = Math.round(errorS * 1000)
  if (!run.settled && !run.jump && now < run.startTime - MIN_SYNC_INTERVAL_MS / 1000) {
    preStartSuspect = Math.abs(errorS) > PRE_START_ERROR_S ? preStartSuspect + 1 : 0
    if (preStartSuspect >= RESCHEDULE_CONFIRMATIONS) {
      preStartSuspect = 0
      stats.startFixes++
      stopRun()
      startFresh(ctx, loaded, now, songNow, rate)
      if (run) (run as Run).settled = true
    }
    return { blocked: false }
  }
  preStartSuspect = 0
  suspect = Math.abs(errorS) > RESCHEDULE_ERROR_S ? suspect + 1 : 0
  if (suspect >= RESCHEDULE_CONFIRMATIONS) {
    suspect = 0
    stats.reschedules++
    const at = now + LEAD_S
    stopRun(at)
    startRun(ctx, loaded, at, songNow + LEAD_S * rate, undefined, rate)
    return { blocked: false }
  }
  if (suspect > 0 || now < run.startTime) return { blocked: false }
  // Drift (docs/29 §5.5): the audio clock's own rate fed forward, the rest pulled in gently - from
  // where no stem has scheduled yet on.
  const segRate = run.rate * driftRate(ctx, errorS / run.rate)
  const last = run.segs[run.segs.length - 1]!
  if (Math.abs(segRate - last.rate) >= RATE_STEP) {
    const from = Math.max(...run.layers.map((layer) => layer.scheduledUntil), last.anchorPos)
    run.segs.push({ anchorTime: timeOf(run, from), anchorPos: from, rate: segRate })
    // Segments everything has played past are no longer needed.
    while (run.segs.length > 2 && run.segs[1]!.anchorTime < now - 1) run.segs.shift()
    stats.rate = segRate
  }
  return { blocked: false }
}

/** A run from the song as it stands: in the count-in its audio is anchored at song time 0 still
 * ahead, otherwise it comes in after the lead. */
function startFresh(ctx: AudioContext, l: Loaded, now: number, songNow: number, rate: number): void {
  if (songNow < 0) startRun(ctx, l, now, songNow, undefined, rate)
  else startRun(ctx, l, now + LEAD_S, songNow + LEAD_S * rate, undefined, rate)
}

/** Test-only. */
export function __stemStatsForTests(): typeof stats {
  return stats
}

/** Test-only: forget all state. */
export function __resetStemsForTests(): void {
  levelCurve = []
  unloadStems()
  gainsWanted = new Map()
  lastSyncAt = -Infinity
  suspect = 0
  clock.reset()
  stats.starts = 0
  stats.reschedules = 0
  stats.startFixes = 0
  stats.late = 0
}
