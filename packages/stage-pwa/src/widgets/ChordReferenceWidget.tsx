import { useTranslation } from 'react-i18next'
import { useShowPart } from '../lib/widgetParts'
import { Segmented } from '../components/ui'
import { useState } from 'react'
import { GuitarChordDiagram } from '../components/GuitarChordDiagram'
import { PianoChordDiagram } from '../components/PianoChordDiagram'
import { CHORD_QUALITIES, lookUpChord, rootName, type ChordQualityId } from '../lib/chordReference'
import { guitarShapeFor } from '../lib/guitarShapes'
import { useContentFontSizeStore } from '../store/useContentFontSizeStore'
import { DEFAULT_SIZE_RATIO, type ChordReferenceConfig } from './chordReferenceConfig'
import { SizeRatioSlider } from './SizeRatioSlider'
import { stageFontSize } from '../lib/stageSize'

// 48px targets: the rehearsal-tier minimum (Probe widgets, GUI audit 2026-09-27; the chips were
// 26 x 31 px).
const chip = (selected: boolean) =>
  `min-h-form min-w-12 rounded-control px-2 py-1 text-base font-medium ${selected ? 'bg-accent text-accent-ink' : 'bg-control-strong text-ink [@media(hover:hover)]:hover:bg-control-strong-hover'}`

/**
 * Chord Cheat Sheet (#24): pick a root and a quality, see the notes, the intervals, a guitar
 * shape and the piano keys - without leaving the Live Dashboard. Works offline (all computed
 * locally) and needs no capability, so it can never grey out. The selection is this widget's own
 * transient state: a lookup, not a setting worth a PouchDB write.
 */
export function ChordReferenceWidget({ config }: { config: ChordReferenceConfig }) {
  const { t } = useTranslation('widgets')
  // Parts left out under "Anzeigen" in the ⋯ menu (Marco, 2026-10-17: declutter every widget).
  const showGuitar = useShowPart('guitar')
  const showPiano = useShowPart('piano')
  const showNotes = useShowPart('notes')
  const showIntervals = useShowPart('intervals')
  const naming = config.noteNaming ?? 'sharp'
  const [root, setRoot] = useState(0)
  const [qualityId, setQualityId] = useState<ChordQualityId>('maj')
  const baseFontSize = useContentFontSizeStore((state) => state.baseFontSize)
  const fontSize = stageFontSize(baseFontSize * (config.sizeRatio ?? DEFAULT_SIZE_RATIO))

  const chord = lookUpChord(root, qualityId, naming)
  const shape = guitarShapeFor(root, qualityId)

  return (
    <div className="flex h-full flex-col gap-2 overflow-hidden text-ink-soft">
      <div className="flex flex-wrap gap-2" role="group" aria-label={t('chord.root')}>
        {Array.from({ length: 12 }, (_, pitchClass) => (
          <button key={pitchClass} type="button" aria-pressed={root === pitchClass} onClick={() => setRoot(pitchClass)} className={chip(root === pitchClass)}>
            {rootName(pitchClass, naming)}
          </button>
        ))}
      </div>
      {/* A line between roots and chord types - they ran into each other (Marco, #1153). */}
      <div className="flex flex-wrap gap-2 border-t border-line pt-2" role="group" aria-label={t('chord.quality')}>
        {CHORD_QUALITIES.map((quality) => (
          <button key={quality.id} type="button" aria-pressed={qualityId === quality.id} onClick={() => setQualityId(quality.id)} className={chip(qualityId === quality.id)}>
            {quality.label}
          </button>
        ))}
      </div>

      <div className="flex flex-col items-start gap-1">
        <span data-testid="chord-symbol" style={{ fontSize }} className="font-bold leading-none text-ink">
          {chord.symbol}
        </span>
        {showNotes && (
          <span className="font-sb-mono text-ink" style={{ fontSize: stageFontSize(fontSize * 0.6) }}>
            {chord.notes.join('  ')}
          </span>
        )}
        {showIntervals && (
          <span className="font-sb-mono text-ink-faint" style={{ fontSize: stageFontSize(fontSize * 0.45) }}>
            {chord.intervals.join('  ')}
          </span>
        )}
      </div>

      {(showGuitar || showPiano) && (
        // The diagrams take what is left and shrink to it - a dashboard never scrolls (#1154).
        <div className="flex min-h-0 flex-1 items-start gap-4">
          {showGuitar && (
            <div className="flex h-full min-w-0 flex-1 items-start">
              {shape ? <GuitarChordDiagram shape={shape} className="max-h-full w-full max-w-[11rem]" /> : <span className="text-sm text-ink-faint">{t('chord.noShape')}</span>}
            </div>
          )}
          {showPiano && (
            <div className="flex h-full min-w-0 flex-[2] items-start">
              <PianoChordDiagram rootPitchClass={root} semitones={chord.semitones} className="max-h-full w-full max-w-xs" />
            </div>
          )}
        </div>
      )}
    </div>
  )
}

export function ChordReferenceConfigPanel({
  config,
  onChange,
}: {
  config: ChordReferenceConfig
  onChange: (next: ChordReferenceConfig) => void
}) {
  const { t } = useTranslation('widgets')
  return (
    <div className="flex flex-col gap-3">
      <Segmented
        label={t('w.noteName')}
        showLabel
        value={config.noteNaming ?? 'sharp'}
        onChange={(value) => onChange({ ...config, noteNaming: value as ChordReferenceConfig['noteNaming'] })}
        options={[{ value: 'sharp', label: t('w.sharp') }, { value: 'flat', label: t('w.flat') }]}
      />
      <SizeRatioSlider label={t('chord.name')} ratio={config.sizeRatio ?? DEFAULT_SIZE_RATIO} onChange={(sizeRatio) => onChange({ ...config, sizeRatio })} />
    </div>
  )
}
