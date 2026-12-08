import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BeatGrid, ShowCue } from 'shared-types'

vi.mock('pouchdb-browser', () => ({
  default: class FakePouchDB {
    changes() {
      return { on: () => undefined, cancel: () => {} }
    }
  },
}))
const box = vi.hoisted(() => ({ width: 1000, height: 206 }))
vi.mock('../../lib/useElementSize', () => ({ useElementSize: () => [() => {}, box] }))
vi.mock('../../lib/trackAnalysis', () => ({ loadTrackAnalysis: vi.fn(async () => null) }))
vi.mock('../../lib/clickEngine', () => ({ startClick: vi.fn(), stopClick: vi.fn() }))
// The editor's Web Audio track (useEditorTrackAudio.test.tsx) - the element plays here.
vi.mock('../../lib/useEditorTrackAudio', () => ({ useEditorTrackAudio: () => false }))
vi.mock('../../lib/songVariantsDb', () => ({ getTrack: vi.fn(async () => new Blob(['stem'])) }))
// Playback state the tapping tests switch on; everything else sees a stopped track.
const trackClock = vi.hoisted(() => ({ isPlaying: false, togglePlay: vi.fn(), rate: 1, setRate: vi.fn(), ref: { current: null as HTMLAudioElement | null } }))
vi.mock('../../lib/useTrackClock', () => ({
  useTrackClock: () => ({
    elapsedMs: 0,
    isPlaying: trackClock.isPlaying,
    duration: 0,
    position: 0,
    togglePlay: trackClock.togglePlay,
    rate: trackClock.rate,
    setRate: trackClock.setRate,
    audioProps: { ref: trackClock.ref },
  }),
}))
// The in-app confirm dialog answers "yes" right away.
const dialog = vi.hoisted(() => ({
  promptFields: vi.fn(async (): Promise<Record<string, string> | null> => null),
  promptText: vi.fn(async (): Promise<string | null> => null),
}))
vi.mock('../../store/useDialogStore', () => ({
  useDialogStore: (select: (state: object) => unknown) => select({ confirm: async () => true, promptFields: dialog.promptFields, promptText: dialog.promptText }),
}))
vi.mock('../../store/useProfilesStore', () => ({
  useProfilesStore: (select: (state: object) => unknown) => select({ profiles: [{ id: 'p1', name: 'Marco' }] }),
}))
vi.mock('../../store/useLogicalDevicesStore', () => ({
  useLogicalDevicesStore: (select: (state: object) => unknown) =>
    select({ devices: [{ id: 'kemper-1', name: 'Kemper Marco', capability: 'kemper-control', pluginId: null, executionTarget: null }] }),
}))

const { TimelineEditor } = await import('./TimelineEditor')
const { useClockStore } = await import('../../store/useClockStore')
const { loadTrackAnalysis } = await import('../../lib/trackAnalysis')
const { useTimelineLanesStore } = await import('../../store/useTimelineLanesStore')
const { useTimelineSnapStore } = await import('../../store/useTimelineSnapStore')
const { useSongVariantsStore } = await import('../../store/useSongVariantsStore')

/** A timeline tool button - on a narrow timeline (as in these tests) the tools sit in the
 * "Werkzeuge" panel (#373), which this opens first when needed. */
function tool(name: string) {
  const found = screen.queryByRole('button', { name })
  if (found) return found
  const toggle = screen.queryByRole('button', { name: 'Werkzeuge' })
  if (toggle && toggle.getAttribute('aria-expanded') !== 'true') fireEvent.click(toggle)
  return screen.getByRole('button', { name })
}

const beatGrid: BeatGrid = { points: [{ id: 'p1', bar: 1, timeMs: 1000 }, { id: 'p2', bar: 9, timeMs: 17000 }], meters: [] }

function setup(extra: { trackId?: string; beatGrid?: BeatGrid; onDetectGrid?: () => Promise<{ bpm: number; beatGrid: BeatGrid } | null>; trackSrc?: string; fill?: boolean; content?: string; cues?: ShowCue[]; startLineTapping?: boolean } = {}) {
  const onChange = vi.fn()
  const utils = render(
    <TimelineEditor
      variantId="v"
      trackId={extra.trackId ?? null}
      trackSrc={extra.trackSrc ?? null}
      beatGrid={extra.beatGrid}
      bpm={120}
      timeSignature="4/4"
      countInEnabled={false}
      countInBars={1}
      content={extra.content ?? ''}
      cues={extra.cues ?? []}
      onChange={onChange}
      onDetectGrid={extra.onDetectGrid}
      fill={extra.fill}
      startLineTapping={extra.startLineTapping}
    />,
  )
  return { onChange, ...utils }
}

describe('TimelineEditor (docs/14 §5a)', () => {
  it('keeps wheel and touchpad gestures to itself - no browser Back swipe, no page zoom (#323)', () => {
    setup({ beatGrid })
    const lanes = screen.getByTestId('timeline-lanes')
    // fireEvent returns false when the listener called preventDefault() - only possible with a
    // non-passive native listener, not React's onWheel.
    expect(fireEvent.wheel(lanes, { deltaX: 120, deltaY: 0, clientX: 500, clientY: 100 })).toBe(false)
    expect(fireEvent.wheel(lanes, { deltaY: -100, ctrlKey: true, clientX: 500, clientY: 100 })).toBe(false)
  })

  it('clears the grid after confirming, and can undo it', async () => {
    const { onChange } = setup({ beatGrid })
    fireEvent.click(tool('Raster löschen'))
    await waitFor(() => expect(onChange).toHaveBeenCalledWith({ beatGrid: undefined, bpm: 120, chordProContent: '', cues: [] }))
    fireEvent.click(screen.getByLabelText('Rückgängig'))
    expect(onChange).toHaveBeenLastCalledWith({ beatGrid, bpm: 120, chordProContent: '', cues: [] })
  })

  it('Tempo ×2 / ÷2 (#654): every bar becomes two, and back - undoable', () => {
    const { onChange } = setup({ beatGrid })
    fireEvent.click(tool('Tempo ×2'))
    const doubled = onChange.mock.lastCall![0] as { bpm: number; beatGrid: { points: { bar: number }[] } }
    expect(doubled.bpm).toBe(240)
    expect(doubled.beatGrid.points.map((p) => p.bar)).toEqual(beatGrid.points.map((p) => 2 * (p.bar - 1) + 1))
    fireEvent.click(screen.getByLabelText('Rückgängig'))
    expect(onChange).toHaveBeenLastCalledWith({ beatGrid, bpm: 120, chordProContent: '', cues: [] })
  })

  it('has nothing to clear without a grid', () => {
    setup()
    expect(tool('Raster löschen')).toBeDisabled()
  })

  it('without a grid, a detection run sets grid and bpm', async () => {
    const detected: BeatGrid = { points: [{ id: 'd1', bar: 1, timeMs: 800 }], meters: [] }
    const { onChange } = setup({ onDetectGrid: async () => ({ bpm: 121, beatGrid: detected }), trackSrc: 'blob:track' })
    fireEvent.click(tool('Track analysieren'))
    await waitFor(() => expect(onChange).toHaveBeenCalledWith({ bpm: 121, beatGrid: detected, chordProContent: '', cues: [] }))
  })

  it('with a grid, refines it as a preview - the own point stays; "Neu erkennen" still replaces everything (2026-10-15)', async () => {
    // A band speeding up: 120 BPM for 12 bars, then 126 - the one-point grid drifts off.
    const onsetsMs: number[] = []
    for (let i = 0, t = 0; i < 160; i++, t += i <= 48 ? 500 : 60000 / 126) onsetsMs.push(Math.round(t))
    vi.mocked(loadTrackAnalysis).mockResolvedValueOnce({ peaks: { bucketMs: 10, min: [], max: [] }, onsetsMs, durationMs: 80000 } as never)
    const own: BeatGrid = { points: [{ id: 'mine', bar: 1, timeMs: 0 }], meters: [] }
    const detected: BeatGrid = { points: [{ id: 'd1', bar: 1, timeMs: 800 }], meters: [] }
    const { onChange } = setup({ trackId: 't', beatGrid: own, onDetectGrid: async () => ({ bpm: 121, beatGrid: detected }), trackSrc: 'blob:track' })
    await waitFor(() => expect(loadTrackAnalysis).toHaveBeenCalled())
    await new Promise((r) => setTimeout(r, 0))
    fireEvent.click(tool('Track analysieren'))
    const preview = await screen.findByRole('status', { name: 'Raster-Vorschau' })
    expect(preview).toHaveTextContent(/Raster verfeinert: \d+ Punkte? ergänzt/)
    expect(onChange).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Übernehmen' }))
    const next = onChange.mock.calls[0]![0] as { beatGrid: BeatGrid }
    expect(next.beatGrid.points[0]).toEqual({ id: 'mine', bar: 1, timeMs: 0 })
    expect(next.beatGrid.points.length).toBeGreaterThan(1)
  })

  it('offers no problem jump without a track to compare against', () => {
    setup({ beatGrid })
    expect(tool('Nächste Problemstelle')).toBeDisabled()
  })
})

describe('aligning the grid (docs/14 §5a)', () => {
  // No track in these tests: the view fits bar 1 (at 0) + 60 s into 1000 px - 60 ms per px, where
  // bar lines (2 s apart) are 33 px apart, too close to grab. Zoomed in twice (1.6² = 2.56) they
  // are 85 px apart; the zoom keeps the middle (30 s) in place.
  const zoomIn = () => {
    fireEvent.click(tool('Hineinzoomen'))
    fireEvent.click(tool('Hineinzoomen'))
  }
  const msPerPx = 60 / 2.56
  const px = (ms: number) => (ms - (30000 - 500 * msPerPx)) / msPerPx
  function dragGrid(fromMs: number, toMs: number) {
    const lanes = screen.getByTestId('timeline-lanes')
    fireEvent.pointerDown(lanes, { pointerId: 1, clientX: px(fromMs), clientY: 150 })
    fireEvent.pointerMove(lanes, { pointerId: 1, clientX: px(toMs), clientY: 150 })
    fireEvent.pointerUp(lanes, { pointerId: 1, clientX: px(toMs), clientY: 150 })
  }
  const single: BeatGrid = { points: [{ id: 'p1', bar: 1, timeMs: 0 }], meters: [] }

  it('dragging a bar line onto a hit makes it an alignment point; the song bpm follows the first stretch', () => {
    const { onChange } = setup({ beatGrid: single })
    zoomIn()
    dragGrid(30000, 30800) // bar 16 at 120 BPM
    const next = onChange.mock.calls[0]![0] as { beatGrid: BeatGrid; bpm: number }
    expect(next.beatGrid.points.map((p) => p.bar)).toEqual([1, 16])
    expect(next.beatGrid.points[1]!.timeMs).toBeCloseTo(30800, -1)
    expect(next.bpm).toBeCloseTo(116.9, 0) // 60 beats in 30.8 s
  })

  it('refuses a drag past a neighbouring point and says why', () => {
    const { onChange } = setup({ beatGrid: { points: [{ id: 'p1', bar: 1, timeMs: 0 }, { id: 'p2', bar: 17, timeMs: 32000 }], meters: [] } })
    zoomIn()
    dragGrid(30000, 33000) // bar 16 past bar 17
    expect(onChange).not.toHaveBeenCalled()
    expect(screen.getByText(/Takt 16 kann nicht dorthin/)).toBeInTheDocument()
  })

  it('tapping a bar line selects it; ±10 ms moves it as a point, a point can be removed', () => {
    const grid2: BeatGrid = { points: [{ id: 'p1', bar: 1, timeMs: 0 }, { id: 'p2', bar: 16, timeMs: 30000 }], meters: [] }
    const { onChange } = setup({ beatGrid: grid2 })
    zoomIn()
    dragGrid(30000, 30000)
    expect(screen.getByText(/Takt 16 · 0:30.0 · 120.0 BPM · Ausrichtungspunkt/)).toBeInTheDocument()
    fireEvent.click(screen.getByText('+10 ms'))
    expect((onChange.mock.calls[0]![0] as { beatGrid: BeatGrid }).beatGrid.points[1]!.timeMs).toBe(30010)
    fireEvent.click(screen.getByText('Punkt entfernen'))
    expect((onChange.mock.calls[1]![0] as { beatGrid: BeatGrid }).beatGrid.points.map((p) => p.bar)).toEqual([1])
  })

  it('"Taktnummer ändern" renumbers the bars, the beats stay', async () => {
    const grid2: BeatGrid = { points: [{ id: 'p1', bar: 1, timeMs: 0 }, { id: 'p2', bar: 16, timeMs: 30000 }], meters: [] }
    const { onChange } = setup({ beatGrid: grid2 })
    zoomIn()
    dragGrid(30000, 30000)
    dialog.promptFields.mockResolvedValueOnce({ bar: '1' })
    fireEvent.click(screen.getByText('Taktnummer ändern'))
    await waitFor(() => expect(onChange).toHaveBeenCalled())
    expect((onChange.mock.calls[0]![0] as { beatGrid: BeatGrid }).beatGrid.points).toEqual([{ id: 'p2', bar: 1, timeMs: 30000 }])
    expect(screen.getByText(/Takt 16 ist jetzt Takt 1\./)).toBeInTheDocument()
  })

  it('plays slower for tapping: 100 -> 75 -> 50 -> 100 %', () => {
    const { unmount } = setup({ trackSrc: 'blob:track' })
    fireEvent.click(tool('Abspielgeschwindigkeit 100 %'))
    expect(trackClock.setRate).toHaveBeenLastCalledWith(0.75)
    unmount()
    trackClock.rate = 0.5
    setup({ trackSrc: 'blob:track' })
    fireEvent.click(tool('Abspielgeschwindigkeit 50 %'))
    expect(trackClock.setRate).toHaveBeenLastCalledWith(1)
    trackClock.rate = 1
  })

  it('"Takt 1 hier" starts a grid at the playhead', () => {
    const { onChange } = setup()
    fireEvent.click(tool('Takt 1 hier'))
    expect(onChange).toHaveBeenCalledWith({ beatGrid: { points: [expect.objectContaining({ bar: 1 })], meters: [] }, bpm: 120, chordProContent: '', cues: [] })
  })

  it('swiping outside a bar line scrolls instead of moving the grid', () => {
    const { onChange } = setup({ beatGrid: single })
    zoomIn()
    dragGrid(31000, 34000) // halfway between bar 16 (30 s) and bar 17 (32 s): 43 px from either
    expect(onChange).not.toHaveBeenCalled()
  })

  it('zoomed out too far, bar lines cannot be grabbed - a swipe scrolls', () => {
    const { onChange } = setup({ beatGrid: single })
    const lanes = screen.getByTestId('timeline-lanes')
    fireEvent.pointerDown(lanes, { pointerId: 1, clientX: 8000 / 60, clientY: 150 })
    fireEvent.pointerMove(lanes, { pointerId: 1, clientX: 9000 / 60, clientY: 150 })
    fireEvent.pointerUp(lanes, { pointerId: 1, clientX: 9000 / 60, clientY: 150 })
    expect(onChange).not.toHaveBeenCalled()
  })
})

describe('song text on the timeline (docs/14 §6)', () => {
  // No grid, no track: bar 1 at 0:00, the view fits 60 s into 1000 px (60 ms per px). The text
  // lane starts below waveform (96), tempo strip (26), grid (84) and the parts strip (28): y 234.
  const content = ['{part: Verse}', '[00:10.00] First line', '[00:14.00] Second line', 'Third line'].join('\n')
  const textY = 96 + 26 + 84 + 28 + 20
  function dragText(fromMs: number, toMs: number) {
    const lanes = screen.getByTestId('timeline-lanes')
    fireEvent.pointerDown(lanes, { pointerId: 1, clientX: fromMs / 60, clientY: textY })
    fireEvent.pointerMove(lanes, { pointerId: 1, clientX: toMs / 60, clientY: textY })
    fireEvent.pointerUp(lanes, { pointerId: 1, clientX: toMs / 60, clientY: textY })
  }

  it('dragging a line marker writes its time tag, landing on a beat nearby', () => {
    const { onChange } = setup({ content })
    dragText(10000, 12030) // 12 s is a beat at 120 BPM, 30 ms away
    const next = onChange.mock.calls[0]![0] as { chordProContent: string }
    expect(next.chordProContent.split('\n')[1]).toBe('[00:12.00] First line')
  })

  it('a line cannot pass its neighbour', () => {
    const { onChange } = setup({ content })
    dragText(10000, 20000)
    expect((onChange.mock.calls[0]![0] as { chordProContent: string }).chordProContent.split('\n')[1]).toBe('[00:13.90] First line')
  })

  it('tapping a line marker selects it; "Zeit entfernen" removes the tag', () => {
    const { onChange } = setup({ content })
    dragText(14000, 14000)
    expect(screen.getByText(/„Second line“ · 0:14.0/)).toBeInTheDocument()
    fireEvent.click(screen.getByText('Zeit entfernen'))
    expect((onChange.mock.calls[0]![0] as { chordProContent: string }).chordProContent.split('\n')[2]).toBe('Second line')
  })

  it('says how many lines still have no time', () => {
    setup({ content })
    expect(screen.getByRole('status')).toHaveTextContent('1 Zeile noch ohne Zeit')
  })
})

describe('cues on the timeline (docs/14 §7)', () => {
  // The cue lane is the bottom one: y from 96 + 26 + 84 + 28 + 64 + 44 (notes) = 342, 44 px high.
  const cueY = 342 + 22
  const cue: ShowCue = { id: 'c1', timeMs: 12000, targetLogicalDeviceId: 'kemper-1', type: 'kemper.selectRig', payload: { performance: 3, slot: 1 } }
  function pointer(fromMs: number, toMs: number) {
    const lanes = screen.getByTestId('timeline-lanes')
    fireEvent.pointerDown(lanes, { pointerId: 1, clientX: fromMs / 60, clientY: cueY })
    fireEvent.pointerMove(lanes, { pointerId: 1, clientX: toMs / 60, clientY: cueY })
    fireEvent.pointerUp(lanes, { pointerId: 1, clientX: toMs / 60, clientY: cueY })
  }

  it('dragging a cue moves it, landing on a beat nearby', () => {
    const { onChange } = setup({ cues: [cue] })
    pointer(12000, 15040)
    // On a beat now - anchored to its bar and beat, it moves with the grid (#483).
    expect((onChange.mock.calls[0]![0] as { cues: ShowCue[] }).cues).toEqual([{ ...cue, timeMs: 15000, anchor: { bar: 8, beat: 3 } }])
  })

  it('tapping a cue selects it; "Entfernen" removes it', () => {
    const { onChange } = setup({ cues: [cue] })
    pointer(12000, 12000)
    expect(screen.getByText(/Kemper Marco · Performance 4, Slot 1 · 0:12.0/)).toBeInTheDocument()
    fireEvent.click(screen.getByText('Entfernen'))
    expect((onChange.mock.calls[0]![0] as { cues: ShowCue[] }).cues).toEqual([])
  })

  it('a double tap in the cue lane opens the cue window; the chosen device, command and values become the cue', () => {
    const { onChange } = setup()
    pointer(20000, 20000)
    pointer(20000, 20000)
    fireEvent.change(screen.getByLabelText('Gerät'), { target: { value: 'kemper-1' } })
    fireEvent.change(screen.getByLabelText('Befehl'), { target: { value: 'kemper.selectRig' } })
    fireEvent.change(screen.getByLabelText('Performance'), { target: { value: '11' } })
    fireEvent.change(screen.getByLabelText('Slot'), { target: { value: '3' } })
    fireEvent.click(screen.getByText('Übernehmen'))
    expect((onChange.mock.calls[0]![0] as { cues: ShowCue[] }).cues).toEqual([
      expect.objectContaining({ timeMs: 20000, targetLogicalDeviceId: 'kemper-1', type: 'kemper.selectRig', payload: { performance: 11, slot: 3 } }),
    ])
  })

  it('"Bearbeiten" opens the window with the cue\'s values', () => {
    const { onChange } = setup({ cues: [cue] })
    pointer(12000, 12000)
    fireEvent.click(screen.getByText('Bearbeiten'))
    expect((screen.getByLabelText('Performance') as HTMLSelectElement).value).toBe('3')
    fireEvent.change(screen.getByLabelText('Slot'), { target: { value: '5' } })
    fireEvent.click(screen.getByText('Übernehmen'))
    expect((onChange.mock.calls[0]![0] as { cues: ShowCue[] }).cues[0]!.payload).toEqual({ performance: 3, slot: 5 })
  })
})

describe('comments and tab blocks on the timeline (docs/14 §7)', () => {
  // The notes lane: y from 96 + 26 + 84 + 28 + 64 = 298, 44 px high.
  const notesY = 298 + 22
  const content = ['{c: Solo starts in 8th fret}', '[00:10.00] First line', '[00:14.00] Second line', '[00:20.00] Third line'].join('\n')
  function pointer(fromMs: number, toMs: number) {
    const lanes = screen.getByTestId('timeline-lanes')
    fireEvent.pointerDown(lanes, { pointerId: 1, clientX: fromMs / 60, clientY: notesY })
    fireEvent.pointerMove(lanes, { pointerId: 1, clientX: toMs / 60, clientY: notesY })
    fireEvent.pointerUp(lanes, { pointerId: 1, clientX: toMs / 60, clientY: notesY })
  }

  it('dragging a comment attaches it to the line playing where it is dropped', () => {
    const { onChange } = setup({ content })
    pointer(10000, 15500) // the second line plays from 14 s
    expect((onChange.mock.calls[0]![0] as { chordProContent: string }).chordProContent.split('\n')).toEqual([
      '[00:10.00] First line',
      '{c: Solo starts in 8th fret}',
      '[00:14.00] Second line',
      '[00:20.00] Third line',
    ])
  })

  it('tapping a note selects it: who sees it, and removing it', () => {
    const { onChange } = setup({ content })
    pointer(10000, 10000)
    fireEvent.click(screen.getByText('Marco'))
    expect((onChange.mock.calls[0]![0] as { chordProContent: string }).chordProContent.split('\n')[0]).toBe('{cc4Marco: Solo starts in 8th fret}')
    fireEvent.click(screen.getByText('Entfernen'))
    expect((onChange.mock.calls[1]![0] as { chordProContent: string }).chordProContent.split('\n')).toHaveLength(3)
  })

  it('a double tap in the notes lane adds a comment before the line playing there', async () => {
    dialog.promptFields.mockResolvedValueOnce({ text: 'Switch sound' })
    const { onChange } = setup({ content })
    pointer(21000, 21000)
    pointer(21000, 21000)
    await waitFor(() => expect(onChange).toHaveBeenCalled())
    expect((onChange.mock.calls[0]![0] as { chordProContent: string }).chordProContent.split('\n')[3]).toBe('{cc: Switch sound}')
  })
})

describe('TimelineEditor in portrait (full screen, taller than wide)', () => {
  it('keeps time running left to right; the lanes are stacked and share the height', () => {
    box.width = 800
    box.height = 1100
    setup({ beatGrid, fill: true })
    box.width = 1000
    box.height = 206
    const [audio, gridLane] = [...screen.getByTestId('timeline-lanes').querySelectorAll('canvas')]
    // Waveform: full width, 40/62 of what the small grid (64 px) and the fixed lanes leave; the
    // tempo lane (96 px) under it, then the grid.
    expect(audio!.style.width).toBe('800px')
    expect(audio!.style.height).toBe('515px')
    expect(screen.getByTestId('timeline-tempo').style.top).toBe('515px')
    expect(gridLane!.style.top).toBe('611px')
  })
})

describe('tapping lines (#325)', () => {
  const song = ['{part: Verse}', 'First line', 'Second line', 'Third line', 'Fourth line'].join('\n')

  it('opens straight into line tapping, shows the context, undoes taps by button and key', () => {
    trackClock.isPlaying = true
    setup({ content: song, trackSrc: 'blob:track', startLineTapping: true })
    const panel = screen.getByTestId('tap-lines-panel')
    expect(screen.getByTestId('tap-next-line')).toHaveTextContent('First line')
    expect(screen.getByText('Letzte Zeile zurück')).toBeDisabled()

    const tapButton = screen.getByText('TIPP')
    fireEvent.pointerDown(tapButton)
    fireEvent.pointerDown(tapButton)
    expect(screen.getByTestId('tap-prev-line')).toHaveTextContent('Second line')
    expect(screen.getByTestId('tap-next-line')).toHaveTextContent('Third line')
    expect(panel.textContent).toContain('Fourth line')

    fireEvent.click(screen.getByText('Letzte Zeile zurück'))
    expect(screen.getByTestId('tap-next-line')).toHaveTextContent('Second line')

    // Space taps (instead of toggling playback), ArrowUp undoes.
    const timeline = screen.getByLabelText('Timeline')
    fireEvent.keyDown(timeline, { key: ' ' })
    expect(trackClock.togglePlay).not.toHaveBeenCalled()
    expect(screen.getByTestId('tap-next-line')).toHaveTextContent('Third line')
    fireEvent.keyDown(timeline, { key: 'ArrowUp' })
    expect(screen.getByTestId('tap-next-line')).toHaveTextContent('Second line')
    trackClock.isPlaying = false
  })

  it('"Zurück + 4 s" undoes the last tap and replays from before it', () => {
    trackClock.isPlaying = true
    setup({ content: song, trackSrc: 'blob:track', startLineTapping: true })
    trackClock.ref.current!.currentTime = 30
    fireEvent.pointerDown(screen.getByText('TIPP'))
    expect(screen.getByTestId('tap-next-line')).toHaveTextContent('Second line')

    fireEvent.keyDown(screen.getByLabelText('Timeline'), { key: 'ArrowLeft' })
    expect(screen.getByTestId('tap-next-line')).toHaveTextContent('First line')
    // The tap was at the clock's 0 ms here, so playback goes back to the start (never below 0).
    expect(trackClock.ref.current!.currentTime).toBe(0)
    trackClock.isPlaying = false
  })
})

describe('playhead quick actions (#326)', () => {
  // Same lane geometry as above: no grid, no track, 60 ms per px.
  const content = ['{c: Solo starts in 8th fret}', '[00:10.00] First line', '[00:14.00] Second line', '[00:20.00] Third line'].join('\n')
  const cue: ShowCue = { id: 'c1', timeMs: 12000, targetLogicalDeviceId: 'kemper-1', type: 'kemper.selectRig', payload: { performance: 3, slot: 1 } }
  function tapAt(ms: number, y: number) {
    const lanes = screen.getByTestId('timeline-lanes')
    fireEvent.pointerDown(lanes, { pointerId: 1, clientX: ms / 60, clientY: y })
    fireEvent.pointerUp(lanes, { pointerId: 1, clientX: ms / 60, clientY: y })
  }
  function playheadAt(ms: number) {
    useClockStore.setState({ isRunning: false, startedAt: null, accumulatedMs: ms })
  }
  afterEach(() => playheadAt(0))

  it('moves a selected cue to the playhead', () => {
    playheadAt(16500)
    const { onChange } = setup({ cues: [cue] })
    tapAt(12000, 342 + 22)
    fireEvent.click(screen.getByText('Zum Abspielkopf'))
    expect((onChange.mock.calls[0]![0] as { cues: ShowCue[] }).cues).toEqual([{ ...cue, timeMs: 16500, anchor: { bar: 9, beat: 2 } }])
  })

  it('moves a selected lyric line there - only between its neighbours, else it says why', () => {
    playheadAt(12500)
    const { onChange } = setup({ content })
    tapAt(14000, 96 + 26 + 84 + 28 + 20)
    fireEvent.click(screen.getByText('Zum Abspielkopf'))
    expect((onChange.mock.calls[0]![0] as { chordProContent: string }).chordProContent.split('\n')[2]).toBe('[00:12.50] Second line')

    playheadAt(25000)
    fireEvent.click(screen.getByText('Zum Abspielkopf'))
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('status')).toHaveTextContent('nur zwischen ihren Nachbarn')
  })

  it('a note goes to the line playing at the playhead', () => {
    playheadAt(21000)
    const { onChange } = setup({ content })
    tapAt(10000, 298 + 22)
    fireEvent.click(screen.getByText('Zum Abspielkopf'))
    expect((onChange.mock.calls[0]![0] as { chordProContent: string }).chordProContent.split('\n')).toEqual([
      '[00:10.00] First line',
      '[00:14.00] Second line',
      '{c: Solo starts in 8th fret}',
      '[00:20.00] Third line',
    ])
  })

  it('"Cue am Abspielkopf" opens the cue window at the playhead', () => {
    playheadAt(30000)
    setup()
    fireEvent.click(tool('Cue am Abspielkopf'))
    expect(screen.getByText('Cue bei 0:30.0')).toBeInTheDocument()
  })
})

describe('collapsible lanes (#328)', () => {
  afterEach(() => useTimelineLanesStore.setState({ hidden: [] }))
  const cue: ShowCue = { id: 'c1', timeMs: 12000, targetLogicalDeviceId: 'kemper-1', type: 'kemper.selectRig', payload: { performance: 3, slot: 1 } }

  it('hides a lane on this device; the lanes below move up and stay usable', () => {
    setup({ cues: [cue] })
    fireEvent.click(tool('Spuren'))
    fireEvent.click(tool('Notizen'))
    expect(screen.queryByTestId('timeline-notes')).toBeNull()
    expect(useTimelineLanesStore.getState().hidden).toEqual(['notes'])
    // The cue lane now starts where the notes lane was (298) - a tap there selects the cue.
    expect(screen.getByTestId('timeline-cues').style.top).toBe('298px')
    const lanes = screen.getByTestId('timeline-lanes')
    fireEvent.pointerDown(lanes, { pointerId: 1, clientX: 12000 / 60, clientY: 298 + 22 })
    fireEvent.pointerUp(lanes, { pointerId: 1, clientX: 12000 / 60, clientY: 298 + 22 })
    expect(screen.getByText(/Kemper Marco · Performance 4, Slot 1/)).toBeInTheDocument()
  })

  it('keeps the last visible lane', () => {
    useTimelineLanesStore.setState({ hidden: ['audio', 'grid', 'tempo', 'text', 'notes'] })
    setup()
    fireEvent.click(tool('Spuren (1/6)'))
    expect(tool('Cues')).toBeDisabled()
  })
})

describe('"Tempo tippen" for a section (#329)', () => {
  afterEach(() => {
    trackClock.isPlaying = false
    useClockStore.setState({ isRunning: false, startedAt: null, accumulatedMs: 0 })
  })

  it('tapped from bar 16: bar 16 stays, the tapped tempo applies from there, earlier bars untouched', async () => {
    trackClock.isPlaying = true
    const single: BeatGrid = { points: [{ id: 'p1', bar: 1, timeMs: 0 }], meters: [] }
    const { onChange } = setup({ beatGrid: single, trackSrc: 'blob:track' })
    fireEvent.click(tool('Tempo tippen'))
    for (let i = 0; i < 8; i++) {
      useClockStore.setState({ isRunning: false, startedAt: null, accumulatedMs: 30100 + i * 600 })
      fireEvent.pointerDown(screen.getByText(/^TIPP/))
    }
    fireEvent.click(screen.getByText('Tippen beenden (8)'))
    await waitFor(() => expect(onChange).toHaveBeenCalled())
    const next = onChange.mock.calls[0]![0] as { beatGrid: BeatGrid; bpm: number }
    expect(next.beatGrid.points.map((p) => [p.bar, p.timeMs])).toEqual([[1, 0], [16, 30000], [18, 34800]])
    expect(next.bpm).toBe(120)
    expect(screen.getByRole('status')).toHaveTextContent('Tempo ab Takt 16: 100.0 BPM')
  })
})

describe('tapping a ritardando (#354)', () => {
  /** Tools sit in the "Werkzeuge" panel on narrow timelines once #385 is in - open it if it's there. */
  function toolButton(name: string) {
    const panelToggle = screen.queryByRole('button', { name: 'Werkzeuge' })
    if (panelToggle && panelToggle.getAttribute('aria-expanded') !== 'true') fireEvent.click(panelToggle)
    return screen.getByRole('button', { name })
  }

  afterEach(() => {
    trackClock.isPlaying = false
    useClockStore.setState({ isRunning: false, startedAt: null, accumulatedMs: 0 })
  })

  function tapRitardando() {
    // From bar 5 (8 s): 2 bars at 120 BPM, 4 bars slowing evenly to 90 BPM, 2 bars at 90 BPM.
    let t = 8000
    for (let i = 0; i < 33; i++) {
      useClockStore.setState({ isRunning: false, startedAt: null, accumulatedMs: Math.round(t) })
      fireEvent.pointerDown(screen.getByText(/^TIPP/))
      t += i < 8 ? 500 : i < 24 ? 500 + (166.7 * (i - 8 + 0.5)) / 16 : 666.7
    }
  }
  const constant: BeatGrid = { points: [{ id: 'p1', bar: 1, timeMs: 0 }, { id: 'p2', bar: 30, timeMs: 58000 }], meters: [] }

  it('shows the tapped change as a preview first, then applies it as one undo step', async () => {
    trackClock.isPlaying = true
    const { onChange } = setup({ beatGrid: constant, trackSrc: 'blob:track' })
    fireEvent.click(toolButton('Tempo tippen'))
    tapRitardando()
    fireEvent.click(screen.getByText('Tippen beenden (33)'))
    const preview = await screen.findByRole('status', { name: 'Tempo-Vorschau' })
    expect(preview).toHaveTextContent(/Wird langsamer: 1[12]\d → (8|9)\d BPM, Takt 5–13/)
    expect(onChange).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Kurve übernehmen' }))
    expect(onChange).toHaveBeenCalledTimes(1)
    const next = onChange.mock.calls[0]![0] as { beatGrid: BeatGrid }
    expect(next.beatGrid.points.find((p) => p.bar === 5)!.timeMs).toBe(8000)
    expect(next.beatGrid.points.some((p) => p.gradual)).toBe(true)
    expect(next.beatGrid.points.find((p) => p.bar === 30)!.id).toBe('p2')
    expect(screen.queryByRole('status', { name: 'Tempo-Vorschau' })).toBeNull()
  })

  it('"Gleichmäßig" applies one tempo from the same taps instead of the curve (2026-10-15)', async () => {
    trackClock.isPlaying = true
    const { onChange } = setup({ beatGrid: constant, trackSrc: 'blob:track' })
    fireEvent.click(toolButton('Tempo tippen'))
    tapRitardando()
    fireEvent.click(screen.getByText('Tippen beenden (33)'))
    await screen.findByRole('status', { name: 'Tempo-Vorschau' })
    fireEvent.click(screen.getByRole('button', { name: /^Gleichmäßig: \d+\.\d BPM$/ }))
    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1))
    const next = onChange.mock.calls[0]![0] as { beatGrid: BeatGrid }
    expect(next.beatGrid.points.some((p) => p.gradual)).toBe(false)
    expect(next.beatGrid.points.find((p) => p.bar === 5)!.timeMs).toBe(8000)
    expect(screen.queryByRole('status', { name: 'Tempo-Vorschau' })).toBeNull()
  })

  it('"Verwerfen" leaves the grid as it was', async () => {
    trackClock.isPlaying = true
    const { onChange } = setup({ beatGrid: constant, trackSrc: 'blob:track' })
    fireEvent.click(toolButton('Tempo tippen'))
    tapRitardando()
    fireEvent.click(screen.getByText('Tippen beenden (33)'))
    await screen.findByRole('status', { name: 'Tempo-Vorschau' })
    fireEvent.click(screen.getByRole('button', { name: 'Verwerfen' }))
    expect(screen.queryByRole('status', { name: 'Tempo-Vorschau' })).toBeNull()
    expect(onChange).not.toHaveBeenCalled()
  })

  it('no button to mark a stretch gradual by hand any more', () => {
    setup({ beatGrid: constant, trackSrc: 'blob:track' })
    expect(screen.queryByRole('button', { name: 'Tempo ändert sich gleichmäßig' })).toBeNull()
  })
})

describe('what can be grabbed (#331)', () => {
  const cueY = 342 + 22
  const near: ShowCue[] = [
    { id: 'a', timeMs: 12000, targetLogicalDeviceId: 'kemper-1', type: 'kemper.selectRig', payload: { performance: 3, slot: 1 } },
    { id: 'b', timeMs: 13000, targetLogicalDeviceId: 'kemper-1', type: 'kemper.selectRig', payload: { performance: 3, slot: 2 } },
  ]
  function tapAt(ms: number) {
    const lanes = screen.getByTestId('timeline-lanes')
    fireEvent.pointerDown(lanes, { pointerId: 1, clientX: ms / 60, clientY: cueY })
    fireEvent.pointerUp(lanes, { pointerId: 1, clientX: ms / 60, clientY: cueY })
  }

  it('cues closer than two finger widths cannot be grabbed - a tap scrolls instead', () => {
    setup({ cues: near }) // 1 s apart = 17 px at 60 ms per px
    tapAt(12000)
    expect(screen.queryByText(/Performance 4, Slot 1/)).toBeNull()
    const lanes = screen.getByTestId('timeline-lanes')
    fireEvent.pointerMove(lanes, { pointerId: 9, pointerType: 'mouse', buttons: 0, clientX: 12000 / 60, clientY: cueY })
    expect(lanes.style.cursor).toBe('')
  })

  it('says to zoom in while bar lines are too close to drag, and shows a grab hand over a grabbable cue', () => {
    const grid: BeatGrid = { points: [{ id: 'p1', bar: 1, timeMs: 0 }], meters: [] }
    setup({ beatGrid: grid, cues: [near[0]!] }) // 2 s bars = 33 px: too close
    expect(screen.getByRole('status')).toHaveTextContent('Taktstriche zum Ziehen zu dicht – hineinzoomen.')
    const lanes = screen.getByTestId('timeline-lanes')
    fireEvent.pointerMove(lanes, { pointerId: 9, pointerType: 'mouse', buttons: 0, clientX: 12000 / 60, clientY: cueY })
    expect(lanes.style.cursor).toBe('grab')
  })
})

describe('"Werkzeuge" panel (#373)', () => {
  afterEach(() => {
    box.width = 1000
  })

  it('opens over the timeline instead of pushing it down, and closes after an action', () => {
    setup()
    expect(screen.queryByRole('button', { name: 'Takt 1 hier' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Werkzeuge' }))
    const panel = screen.getByRole('dialog', { name: 'Werkzeuge' })
    expect(panel.className).toContain('absolute')
    fireEvent.click(screen.getByRole('button', { name: 'Takt 1 hier' }))
    expect(screen.queryByRole('dialog', { name: 'Werkzeuge' })).not.toBeInTheDocument()
  })

  it('stays open for switches (Einrasten, Spuren and the lanes)', () => {
    setup()
    fireEvent.click(screen.getByRole('button', { name: 'Werkzeuge' }))
    fireEvent.click(screen.getByRole('button', { name: 'Einrasten' }))
    fireEvent.click(screen.getByRole('button', { name: 'Spuren' }))
    fireEvent.click(screen.getByRole('button', { name: 'Notizen' }))
    expect(screen.getByRole('dialog', { name: 'Werkzeuge' })).toBeInTheDocument()
    useTimelineSnapStore.setState({ snapping: true })
    useTimelineLanesStore.setState({ hidden: [] })
  })

  it('closes on a tap outside and with Escape', () => {
    setup()
    fireEvent.click(screen.getByRole('button', { name: 'Werkzeuge' }))
    fireEvent.pointerDown(screen.getByTestId('timeline-lanes'))
    expect(screen.queryByRole('dialog', { name: 'Werkzeuge' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Werkzeuge' }))
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: 'Werkzeuge' })).not.toBeInTheDocument()
  })

  it('a wide PC window keeps the plain tool row', () => {
    box.width = 1800
    setup()
    expect(screen.queryByRole('button', { name: 'Werkzeuge' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Takt 1 hier' })).toBeInTheDocument()
  })
})

describe('snapping switch (#332)', () => {
  afterEach(() => useTimelineSnapStore.setState({ snapping: true }))
  const content = ['{part: Verse}', '[00:10.00] First line', '[00:14.00] Second line', 'Third line'].join('\n')
  const textY = 96 + 26 + 84 + 28 + 20
  function dragText(fromMs: number, toMs: number) {
    const lanes = screen.getByTestId('timeline-lanes')
    fireEvent.pointerDown(lanes, { pointerId: 1, clientX: fromMs / 60, clientY: textY })
    fireEvent.pointerMove(lanes, { pointerId: 1, clientX: toMs / 60, clientY: textY })
    fireEvent.pointerUp(lanes, { pointerId: 1, clientX: toMs / 60, clientY: textY })
  }

  it('switched off, a dragged line lands exactly where it is dropped; the choice stays on this device', () => {
    const { onChange } = setup({ content })
    fireEvent.click(tool('Einrasten'))
    expect(useTimelineSnapStore.getState().snapping).toBe(false)
    expect(tool('Einrasten')).toHaveAttribute('aria-pressed', 'false')
    dragText(10000, 12030) // with snapping it would land on the beat at 12 s
    expect((onChange.mock.calls[0]![0] as { chordProContent: string }).chordProContent.split('\n')[1]).toBe('[00:12.03] First line')
  })

  it('fine mode (#334): pulled 140 px away vertically, a sideways move counts only a sixth, and says so', () => {
    useTimelineSnapStore.setState({ snapping: false })
    const { onChange } = setup({ content })
    const lanes = screen.getByTestId('timeline-lanes')
    fireEvent.pointerDown(lanes, { pointerId: 1, clientX: 10000 / 60, clientY: textY })
    fireEvent.pointerMove(lanes, { pointerId: 1, clientX: 10000 / 60 + 10, clientY: textY }) // 10 px at full speed = 600 ms
    fireEvent.pointerMove(lanes, { pointerId: 1, clientX: 10000 / 60 + 10, clientY: textY + 140 }) // only down: no jump
    fireEvent.pointerMove(lanes, { pointerId: 1, clientX: 10000 / 60 + 70, clientY: textY + 140 }) // 60 px count as 10 = 600 ms
    expect(screen.getByText('Feinmodus 1:6')).toBeInTheDocument()
    fireEvent.pointerUp(lanes, { pointerId: 1, clientX: 10000 / 60 + 70, clientY: textY + 140 })
    expect(screen.queryByText(/Feinmodus/)).not.toBeInTheDocument()
    expect((onChange.mock.calls[0]![0] as { chordProContent: string }).chordProContent.split('\n')[1]).toBe('[00:11.20] First line')
  })

  it('fine mode is off while snapping is on - snapping decides', () => {
    const { onChange } = setup({ content })
    const lanes = screen.getByTestId('timeline-lanes')
    fireEvent.pointerDown(lanes, { pointerId: 1, clientX: 10000 / 60, clientY: textY })
    fireEvent.pointerMove(lanes, { pointerId: 1, clientX: 12030 / 60, clientY: textY + 140 })
    expect(screen.queryByText(/Feinmodus/)).not.toBeInTheDocument()
    fireEvent.pointerUp(lanes, { pointerId: 1, clientX: 12030 / 60, clientY: textY + 140 })
    expect((onChange.mock.calls[0]![0] as { chordProContent: string }).chordProContent.split('\n')[1]).toBe('[00:12.00] First line')
  })

  it('with the switch off, holding Alt snaps after all - Alt inverts the switch', () => {
    useTimelineSnapStore.setState({ snapping: false })
    const { onChange } = setup({ content })
    fireEvent.keyDown(window, { key: 'Alt', altKey: true })
    expect(tool('Einrasten')).toHaveAttribute('aria-pressed', 'true')
    dragText(10000, 12030)
    expect((onChange.mock.calls[0]![0] as { chordProContent: string }).chordProContent.split('\n')[1]).toBe('[00:12.00] First line')
    fireEvent.keyUp(window, { key: 'Alt', altKey: false })
    expect(tool('Einrasten')).toHaveAttribute('aria-pressed', 'false')
    expect(useTimelineSnapStore.getState().snapping).toBe(false)
  })

  it('holding Alt drags freely for as long as it is held, and the switch shows it', () => {
    const { onChange } = setup({ content })
    fireEvent.keyDown(window, { key: 'Alt', altKey: true })
    expect(tool('Einrasten')).toHaveAttribute('aria-pressed', 'false')
    dragText(10000, 12030)
    expect((onChange.mock.calls[0]![0] as { chordProContent: string }).chordProContent.split('\n')[1]).toBe('[00:12.03] First line')
    fireEvent.keyUp(window, { key: 'Alt', altKey: false })
    expect(tool('Einrasten')).toHaveAttribute('aria-pressed', 'true')
    expect(useTimelineSnapStore.getState().snapping).toBe(true)
  })
})

describe('TimelineEditor - shift everything (#330)', () => {
  /** Tools sit in the "Werkzeuge" panel on narrow timelines once #385 is in - open it if it's there. */
  function toolButton(name: string) {
    const panelToggle = screen.queryByRole('button', { name: 'Werkzeuge' })
    if (panelToggle && panelToggle.getAttribute('aria-expanded') !== 'true') fireEvent.click(panelToggle)
    return screen.getByRole('button', { name })
  }

  const lanes = () => screen.getByTestId('timeline-lanes')
  const textY = 96 + 26 + 84 + 28 + 20
  function dragLanes(fromMs: number, toMs: number, y = 50) {
    fireEvent.pointerDown(lanes(), { pointerId: 1, clientX: fromMs / 60, clientY: y })
    fireEvent.pointerMove(lanes(), { pointerId: 1, clientX: toMs / 60, clientY: y })
    fireEvent.pointerUp(lanes(), { pointerId: 1, clientX: toMs / 60, clientY: y })
  }
  const song = {
    beatGrid: { points: [{ id: 'p1', bar: 1, timeMs: 500 }], meters: [] },
    content: '[00:01.00]First line\n[00:05.00]Second line',
    cues: [{ id: 'c1', timeMs: 3000 } as unknown as ShowCue],
  }

  it('"Ganzen Song verschieben" switches the shift mode on; one drag moves grid, lines and cues together', () => {
    const { onChange } = setup(song)
    fireEvent.click(toolButton('Ganzen Song verschieben'))
    expect(screen.getByRole('status', { name: 'Verschieben' })).toHaveTextContent('in der Timeline ziehen')
    dragLanes(10000, 12000)
    expect(onChange).toHaveBeenCalledTimes(1)
    const next = onChange.mock.calls[0][0]
    expect(next.beatGrid.points[0].timeMs).toBe(2500)
    expect(next.chordProContent).toMatch(/\[00:03\.00\] ?First line/)
    expect(next.chordProContent).toMatch(/\[00:07\.00\] ?Second line/)
    expect(next.cues[0].timeMs).toBe(5000)
    // The mode stays on for another drag until "Fertig".
    fireEvent.click(screen.getByRole('button', { name: 'Fertig' }))
    expect(screen.queryByRole('status', { name: 'Verschieben' })).not.toBeInTheDocument()
  })

  it('from a selected line: only that line and everything after it moves', () => {
    const { onChange } = setup(song)
    fireEvent.pointerDown(lanes(), { pointerId: 1, clientX: 5000 / 60, clientY: textY })
    fireEvent.pointerUp(lanes(), { pointerId: 1, clientX: 5000 / 60, clientY: textY })
    fireEvent.click(screen.getByRole('button', { name: 'Alles danach verschieben' }))
    dragLanes(10000, 11000)
    const next = onChange.mock.calls[0][0]
    expect(next.chordProContent).toMatch(/\[00:01\.00\] ?First line/)
    expect(next.chordProContent).toMatch(/\[00:06\.00\] ?Second line/)
    expect(next.cues[0].timeMs).toBe(3000)
  })

  it('a drag to the left stops at 0:00', () => {
    const { onChange } = setup({ content: '[00:01.00]First line' })
    fireEvent.click(toolButton('Ganzen Song verschieben'))
    dragLanes(10000, 5000)
    expect(onChange.mock.calls[0][0].chordProContent).toMatch(/\[00:00\.00\] ?First line/)
  })

  it('"Sekunden eingeben…" is the exact alternative', async () => {
    dialog.promptText.mockResolvedValueOnce('2')
    const { onChange } = setup(song)
    fireEvent.click(toolButton('Ganzen Song verschieben'))
    fireEvent.click(screen.getByRole('button', { name: 'Sekunden eingeben…' }))
    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1))
    expect(onChange.mock.calls[0][0].cues[0].timeMs).toBe(5000)
  })
})


describe('stems under the timeline (docs/22 §5)', () => {
  const stem = (id: string, label: string, role: string) => ({ id, kind: 'stem', label, role, source: 'stem-separation', parentTrackId: 't', mimeType: 'audio/webm', addedAt: 0 })
  const track = { id: 't', kind: 'band-mix', label: 'Band', source: 'upload', parentTrackId: null, mimeType: 'audio/webm', addedAt: 0 }
  function withStems() {
    useSongVariantsStore.setState({ variants: [{ id: 'v', tracks: [track, stem('drums', 'Schlagzeug', 'drums'), stem('bass', 'Bass', 'bass')] }] } as never)
  }
  afterEach(() => {
    useSongVariantsStore.setState({ variants: [] } as never)
    localStorage.removeItem('sb:timeline:stems-open')
  })

  it('are collapsed by default and open into one lane per stem; tapping one plays only it', async () => {
    withStems()
    setup({ trackId: 't', trackSrc: 'blob:track' })
    expect(screen.queryByRole('button', { name: /^Schlagzeug/ })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Einzelspuren (2)' }))
    await waitFor(() => expect(loadTrackAnalysis).toHaveBeenCalledWith('v', 'bass'))
    // The track clock is mocked here - without a stem soloed the element has no source of its own.
    const audio = document.querySelector('audio')!
    expect(audio.getAttribute('src')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /^Schlagzeug/ }))
    await waitFor(() => expect(audio.getAttribute('src')).toMatch(/^blob:/))
    expect(screen.getByRole('button', { name: /^Schlagzeug/ })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(screen.getByRole('button', { name: /^Schlagzeug/ }))
    await waitFor(() => expect(audio.getAttribute('src')).toBeNull())
    expect(localStorage.getItem('sb:timeline:stems-open')).toBe('1')
  })

  it('"Track analysieren" asks which stem or the mix its hits come from', async () => {
    withStems()
    // Mix: a band speeding up - the one-point grid drifts off. Drums: exactly on the grid.
    const drifting: number[] = []
    for (let i = 0, t = 0; i < 160; i++, t += i <= 48 ? 500 : 60000 / 126) drifting.push(Math.round(t))
    const steady = Array.from({ length: 160 }, (_, i) => i * 500)
    vi.mocked(loadTrackAnalysis).mockImplementation(async (_v: string, id: string) => ({ peaks: { bucketMs: 10, min: [], max: [] }, onsetsMs: id === 'drums' ? steady : drifting, durationMs: 80000 }) as never)
    const own: BeatGrid = { points: [{ id: 'mine', bar: 1, timeMs: 0 }], meters: [] }
    setup({ trackId: 't', beatGrid: own, trackSrc: 'blob:track', onDetectGrid: async () => null })
    fireEvent.click(screen.getByRole('button', { name: 'Einzelspuren (2)' }))
    await waitFor(() => expect(loadTrackAnalysis).toHaveBeenCalledWith('v', 'drums'))
    await new Promise((r) => setTimeout(r, 0))
    dialog.promptFields.mockResolvedValueOnce({ source: 'drums' })
    fireEvent.click(tool('Track analysieren'))
    expect(await screen.findByText('Das Raster passt schon - nichts zu ergänzen.')).toBeInTheDocument()
    const [title, fields] = dialog.promptFields.mock.lastCall as unknown as [string, { options: { label: string }[] }[]]
    expect(title).toBe('Welche Spur analysieren?')
    expect(fields[0]!.options.map((o: { label: string }) => o.label)).toEqual(['Mix (ganzer Track)', 'Schlagzeug', 'Bass'])
    expect(screen.getByRole('button', { name: /Treffer aus Schlagzeug/ })).toBeInTheDocument()
    dialog.promptFields.mockResolvedValueOnce({ source: '' })
    fireEvent.click(tool('Track analysieren'))
    expect(await screen.findByRole('status', { name: 'Raster-Vorschau' })).toBeInTheDocument()
    // Cancelled: nothing analysed.
    dialog.promptFields.mockClear()
    dialog.promptFields.mockResolvedValueOnce(null)
    fireEvent.click(tool('Track analysieren'))
    await waitFor(() => expect(dialog.promptFields).toHaveBeenCalledTimes(1))
    vi.mocked(loadTrackAnalysis).mockReset()
    vi.mocked(loadTrackAnalysis).mockResolvedValue(null)
  })
})

describe('phone layout (2026-10-16)', () => {
  afterEach(() => {
    box.width = 1000
  })

  it('keeps one top row: zoom, speed, click and mix wait in the tools panel', () => {
    box.width = 375
    setup({ trackSrc: 'blob:track' })
    expect(screen.queryByRole('button', { name: 'Klick' })).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Hineinzoomen')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Werkzeuge' }))
    // An on/off setting is a chip with a box (docs/15 D5/D7), and flipping it keeps the panel open.
    fireEvent.click(screen.getByRole('button', { name: 'Klick' }))
    expect(screen.getByRole('button', { name: 'Klick' })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByRole('dialog', { name: 'Werkzeuge' })).toBeInTheDocument()
  })

  it('a tablet keeps them in the top row', () => {
    box.width = 800
    setup({ trackSrc: 'blob:track' })
    expect(screen.getByRole('button', { name: 'Klick' })).toBeInTheDocument()
  })
})

describe('section start of a part (#479)', () => {
  const content = ['{part: Verse}', '[00:10.00] First line', '{part: Chorus}', '[00:14.00] Second line'].join('\n')
  function tapAt(ms: number, y: number) {
    const lanes = screen.getByTestId('timeline-lanes')
    fireEvent.pointerDown(lanes, { pointerId: 1, clientX: ms / 60, clientY: y })
    fireEvent.pointerUp(lanes, { pointerId: 1, clientX: ms / 60, clientY: y })
  }

  it('a tapped part shows where its section starts; − / + set it by hand as {x_bar}, "Automatisch" takes it back', () => {
    const { onChange } = setup({ content })
    tapAt(15000, 96 + 26 + 84 + 10)
    expect(screen.getByText(/Abschnitt ab Takt \(automatisch\)/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Größer' }))
    const written = (onChange.mock.calls.slice(-1)[0]![0] as { chordProContent: string }).chordProContent
    expect(written.split('\n')).toEqual(['{part: Verse}', '[00:10.00] First line', '{part: Chorus}', expect.stringMatching(/^\{x_bar: \d+\}$/), '[00:14.00] Second line'])
  })
})
