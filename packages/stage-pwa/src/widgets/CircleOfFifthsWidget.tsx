import { useTranslation } from 'react-i18next'
import { useShowPart } from '../lib/widgetParts'
import { Dialog, Segmented } from '../components/ui'
import { ScaleFretboard } from '../components/ScaleFretboard'
import { useState } from 'react'
import {
  circleLabel,
  describeSignature,
  keyName,
  keyRelations,
  relationLabel,
  scaleNotes,
  wedgeCentre,
  wedgePath,
  type CircleKey,
} from '../lib/circleOfFifths'
import { CIRCLE_VIEWBOX, circleLabelUnits } from '../lib/stageWidgetLayout'
import { useElementSize } from '../lib/useElementSize'
import { useContentFontSizeStore } from '../store/useContentFontSizeStore'
import { DEFAULT_SIZE_RATIO, type CircleOfFifthsConfig } from './circleOfFifthsConfig'
import { SizeRatioSlider } from './SizeRatioSlider'
import { stageFontSize } from '../lib/stageSize'

const CENTRE = 100
const RING_RADII = { major: { inner: 66, outer: 96 }, minor: { inner: 38, outer: 64 } } as const

type Role = 'selected' | 'neighbour' | 'none'

const WEDGE_STYLE: Record<Role, { fill: string; text: string }> = {
  selected: { fill: 'fill-accent', text: 'fill-accent-ink' },
  neighbour: { fill: 'fill-control-strong', text: 'fill-ink' },
  none: { fill: 'fill-control', text: 'fill-ink-soft' },
}

/**
 * Interactive Circle of Fifths (#24). Tap a slice on either ring: only that slice lights up (the
 * relative key no more - Marco, #1152), Dominante and Subdominante next to it get a light shade.
 * The readout underneath spells the relations out, in the selected key's direction (#1151).
 * All computed locally (circleOfFifths.ts); the selection is the widget's own transient state.
 *
 * The circle fills the space the readout leaves (beside it in a wide tile, above it otherwise)
 * and its labels are sized in SVG units for the drawn size, so they render at the 16px stage
 * floor (they were 11-14px at the old 4 x 7 default, GUI audit 2026-09-27).
 */
export function CircleOfFifthsWidget({ config }: { config: CircleOfFifthsConfig }) {
  const { t } = useTranslation('widgets')
  // Parts left out under "Anzeigen" in the ⋯ menu (Marco, 2026-10-17: declutter every widget).
  const showRelations = useShowPart('relations')
  const showSignature = useShowPart('signature')
  const showScale = useShowPart('scale')
  const naming = config.noteNaming ?? 'sharp'
  const [selected, setSelected] = useState<CircleKey>({ ring: 'major', index: 0 })
  const [fretboardOpen, setFretboardOpen] = useState(false)
  const baseFontSize = useContentFontSizeStore((state) => state.baseFontSize)
  const fontSize = stageFontSize(baseFontSize * (config.sizeRatio ?? DEFAULT_SIZE_RATIO))
  const relations = keyRelations(selected)
  const scale = scaleNotes(relations.selected, circleLabel(relations.selected, naming))
  const [rootRef, root] = useElementSize()
  const [circleRef, circle] = useElementSize()
  const beside = root.width > 0 && root.width >= root.height * 1.3
  const labelUnits = circleLabelUnits(Math.min(circle.width, circle.height))

  const roleOf = (key: CircleKey): Role => {
    const same = (other: CircleKey) => other.ring === key.ring && other.index === key.index
    if (same(relations.selected)) return 'selected'
    if (same(relations.dominant) || same(relations.subdominant)) return 'neighbour'
    return 'none'
  }

  return (
    <div
      ref={rootRef}
      className={`flex h-full items-center gap-2 overflow-hidden text-ink-soft ${beside ? 'flex-row' : 'flex-col'}`}
    >
      <div ref={circleRef} className="flex min-h-0 w-full min-w-0 flex-1 items-center justify-center">
        <svg viewBox={`0 0 ${CIRCLE_VIEWBOX} ${CIRCLE_VIEWBOX}`} role="group" aria-label={t('cof.aria')} className="h-full w-full">
          {(['major', 'minor'] as const).flatMap((ring) =>
            Array.from({ length: 12 }, (_, index) => {
              const key: CircleKey = { ring, index }
              const style = WEDGE_STYLE[roleOf(key)]
              const radii = RING_RADII[ring]
              const label = circleLabel(key, naming)
              const centre = wedgeCentre(CENTRE, CENTRE, (radii.inner + radii.outer) / 2, index)
              return (
                <g key={`${ring}-${index}`} role="button" tabIndex={0} aria-label={label} aria-pressed={roleOf(key) === 'selected'} className="cursor-pointer outline-none"
                  onClick={() => setSelected(key)}
                  onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && setSelected(key)}
                >
                  <path d={wedgePath(CENTRE, CENTRE, radii.inner, radii.outer, index)} className={`${style.fill} stroke-ink-faint`} strokeWidth={0.8} />
                  <text x={centre.x} y={centre.y} textAnchor="middle" dominantBaseline="central" fontSize={labelUnits[ring]} fontWeight={700} className={`pointer-events-none ${style.text}`}>
                    {label}
                  </text>
                </g>
              )
            }),
          )}
        </svg>
      </div>

      <div
        style={{ fontSize }}
        className={`flex flex-shrink-0 flex-col items-center gap-0.5 text-center ${beside ? 'max-w-[45%]' : ''}`}
      >
        <span className="font-bold text-ink">{keyName(relations.selected, circleLabel(relations.selected, naming))}</span>
        {showRelations && (
          <>
            <span className="text-[length:max(var(--sb-text-min),0.7em)] text-ink-muted">
              {t('cof.relative')}: <span className="font-semibold text-ink">{keyName(relations.relative, relationLabel(relations.relative, relations.selected, naming))}</span>
            </span>
            <span className="text-[length:max(var(--sb-text-min),0.7em)] text-ink-muted">
              {t('cof.dominant')}: <span className="font-semibold text-ink">{relationLabel(relations.dominant, relations.selected, naming)}</span>
              {' · '}
              {t('cof.subdominant')}: <span className="font-semibold text-ink">{relationLabel(relations.subdominant, relations.selected, naming)}</span>
            </span>
          </>
        )}
        {/* The key's seven notes; a tap shows them on the neck (Marco, 2026-12-15). */}
        {showScale && (
          <button
            type="button"
            data-testid="scale-notes"
            onClick={() => setFretboardOpen(true)}
            className="min-h-form rounded-control px-2 text-[length:max(var(--sb-text-min),0.7em)] text-ink-muted [@media(hover:hover)]:hover:bg-control-hover"
          >
            {t('cof.scale')}: <span className="font-semibold text-ink underline decoration-ink-faint decoration-dotted underline-offset-4">{scale.join(' ')}</span>
          </button>
        )}
        {showSignature && <span className="text-[length:max(var(--sb-text-min),0.7em)] text-ink-faint">{describeSignature(relations.selected.index, naming)}</span>}
      </div>

      {fretboardOpen && (
        <Dialog title={t('cof.fretboardTitle', { key: keyName(relations.selected, circleLabel(relations.selected, naming)) })} size="xl" onClose={() => setFretboardOpen(false)}>
          <ScaleFretboard notes={scale} />
        </Dialog>
      )}
    </div>
  )
}

export function CircleOfFifthsConfigPanel({
  config,
  onChange,
}: {
  config: CircleOfFifthsConfig
  onChange: (next: CircleOfFifthsConfig) => void
}) {
  const { t } = useTranslation('widgets')
  return (
    <div className="flex flex-col gap-3">
      <Segmented
        label={t('w.noteName')}
        showLabel
        value={config.noteNaming ?? 'sharp'}
        onChange={(value) => onChange({ ...config, noteNaming: value as CircleOfFifthsConfig['noteNaming'] })}
        options={[{ value: 'sharp', label: t('w.sharp') }, { value: 'flat', label: t('w.flat') }]}
      />
      <SizeRatioSlider label={t('cof.description')} ratio={config.sizeRatio ?? DEFAULT_SIZE_RATIO} onChange={(sizeRatio) => onChange({ ...config, sizeRatio })} />
    </div>
  )
}
