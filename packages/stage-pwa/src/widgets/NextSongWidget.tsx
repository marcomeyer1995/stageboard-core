import { useLayoutEffect, useRef, useState } from 'react'
import i18n from '../i18n'
import { useTranslation } from 'react-i18next'
import { useShowPart } from '../lib/widgetParts'
import { useTouchSizes } from '../components/ui/PrepTier'
import { isHeadingEntry, isSongEntry, type SetlistEntry } from 'shared-types'
import { useShowModeCore } from '../lib/showMode'
import { useContentFontSizeStore } from '../store/useContentFontSizeStore'
import { DEFAULT_SIZE_RATIO, type NextSongConfig } from './nextSongConfig'
import { SizeRatioSlider } from './SizeRatioSlider'
import { MasterTakeoverButton } from '../components/MasterTakeoverButton'
import { stageFontSize } from '../lib/stageSize'
import { lineHeightFor, nextSongLayout } from '../lib/gigWidgetLayout'
import { useElementSize } from '../lib/useElementSize'
import { Icon } from '../components/Icon'
import { useDashboardHasWidget } from '../lib/dashboardWidgets'
import { stageVariantLabel, VARIANT_ISSUE_LABEL } from '../lib/variantLabel'

/** What to call a non-song queue entry on screen. */
function itemLabel(entry: SetlistEntry): string {
  return isHeadingEntry(entry) ? i18n.t('widgets:w.section') : i18n.t('widgets:w.announcement')
}

/** Sized as a ratio of the device-wide default, not auto-fit to the tile (Marco, 2026-09-14). */
export function NextSongWidget({ config }: { config: NextSongConfig }) {
  const { t } = useTranslation('widgets')
  const { queue, canControl, next, previous } = useShowModeCore()
  // The takeover lives in the transport when the dashboard has one (2026-10-16): here it squeezed
  // the info to "Aktuel… / Next…" on the phone - without control this stays the flat bar (docs/07).
  const takeoverElsewhere = useDashboardHasWidget('show-transport')
  const { previousEntry, currentEntry, nextEntry, currentSong, nextSong, currentVariant, nextVariant } = queue
  const currentItem = currentEntry && !isSongEntry(currentEntry) ? currentEntry : null
  const nextItem = nextEntry && !isSongEntry(nextEntry) ? nextEntry : null
  const baseFontSize = useContentFontSizeStore((state) => state.baseFontSize)
  const fontSize = stageFontSize(baseFontSize * (config.sizeRatio ?? DEFAULT_SIZE_RATIO))

  const [boxRef, box] = useElementSize()
  const touchSizes = useTouchSizes()
  const showCurrentLine = useShowPart('current')
  const showNextLine = useShowPart('next')
  const planned = nextSongLayout(box.width, box.height, lineHeightFor(fontSize), touchSizes, Number(showCurrentLine) + Number(showNextLine))
  // The plan estimates a line's height; when the stacked form still overflows its tile (the
  // phone in landscape cut "Zurück"/"Weiter" by 9 px, test runner #829), it goes side by side for
  // that size - tried once per size, like the section widget.
  const rootRef = useRef<HTMLDivElement | null>(null)
  const [overflow, setOverflow] = useState({ key: '', stackedOverflows: false })
  const sizeKey = `${box.width}×${box.height}`
  const flat = planned.stacked && overflow.key === sizeKey && overflow.stackedOverflows
  const layout = flat ? nextSongLayout(box.width, box.height, lineHeightFor(fontSize), touchSizes, 0) : planned
  useLayoutEffect(() => {
    const root = rootRef.current
    if (!root || box.height === 0 || overflow.key === sizeKey || !planned.stacked) return
    setOverflow({ key: sizeKey, stackedOverflows: root.scrollHeight > root.clientHeight + 1 })
  }, [box.height, overflow.key, sizeKey, planned.stacked])
  // Buttons fill the widget's height (or the row under the info when stacked), at least the
  // touch size - "Weiter" is the action hit mid-show (lib/gigWidgetLayout.ts).
  // A tile lower than a stage button (30 px in a phone's landscape dashboard, #829): the buttons
  // fill it whole - small, never cut. The dashboard then needs more room for this widget.
  const tooLow = box.height > 0 && box.height < touchSizes.touch
  const buttonClass = `h-full ${tooLow ? 'min-h-0' : 'min-h-touch'} min-w-touch rounded-control bg-control-strong px-4 font-bold text-ink [@media(hover:hover)]:hover:bg-control-strong-hover disabled:cursor-not-allowed disabled:opacity-40`

  // Each line can be hidden in the ⋯ menu (Marco, 2026-10-17); with both off only the buttons stay.
  const showCurrent = showCurrentLine
  const showNext = showNextLine
  const current = !showCurrent ? null : currentItem ? (
    <>
      {itemLabel(currentItem)}: <span className="font-semibold text-ink">{currentItem.title}</span>
    </>
  ) : currentSong ? (
    <>
      {t('next-song.parts.current')}: <span className="font-semibold text-ink">{currentSong.title}</span>
      {queue.currentVariantIssue && (
        <span className="ml-1 font-semibold text-danger">({VARIANT_ISSUE_LABEL[queue.currentVariantIssue]})</span>
      )}
      {currentVariant && !currentVariant.isDefault && (
        <span className="ml-1 text-[length:max(var(--sb-text-min),0.6em)] text-accent">({stageVariantLabel(currentVariant.label)})</span>
      )}
    </>
  ) : (
    t('w.noSongs')
  )
  const upcoming = !showNext ? null : nextItem ? (
    <>
      {t('next-song.parts.next')}: <span className="font-semibold text-ink">{nextItem.title}</span> ({itemLabel(nextItem)})
    </>
  ) : nextSong ? (
    <>
      {t('next-song.parts.next')}: <span className="font-semibold text-ink">{nextSong.title}</span>{' '}
      {queue.nextVariantIssue ? (
        <span className="font-semibold text-danger">({VARIANT_ISSUE_LABEL[queue.nextVariantIssue]})</span>
      ) : (
        `(${(nextVariant ?? nextSong).bpm} BPM)`
      )}
      {nextVariant && !nextVariant.isDefault && (
        <span className="ml-1 text-[length:max(var(--sb-text-min),0.6em)] text-accent">({nextVariant.label})</span>
      )}
    </>
  ) : null

  // With "Aktuell" and "Next" both hidden the buttons take the whole width (Marco, 2026-10-17).
  const hasInfo = Boolean(current || upcoming)

  return (
    <div
      ref={(node) => {
        boxRef(node)
        rootRef.current = node
      }}
      className={`flex h-full gap-2 text-ink-soft ${layout.stacked ? 'flex-col' : 'items-stretch justify-between'}`}
    >
      {hasInfo && (
        <div style={{ fontSize }} className={`flex min-w-0 flex-col justify-center ${layout.stacked ? '' : 'flex-1'}`}>
          {layout.twoLines || !current || !upcoming ? (
            <>
              {current && <span className="truncate">{current}</span>}
              {upcoming && <span className="truncate">{upcoming}</span>}
            </>
          ) : (
            <span className="truncate">
              {current}
              {' | '}
              {upcoming}
            </span>
          )}
        </div>
      )}
      {canControl ? (
        <div className={`flex gap-2 ${layout.stacked || !hasInfo ? 'min-h-0 flex-1' : ''}`}>
          <button type="button" onClick={previous} disabled={!previousEntry} title={t('next.prevTitle')} className={`${buttonClass} ${layout.stacked || !hasInfo ? 'flex-1' : ''}`}>
            {layout.shortLabels ? (
              <Icon name="previous" size="2.25rem" />
            ) : (
              <span className="flex items-center justify-center gap-1">
                <Icon name="previous" /> {t('next.back')}
              </span>
            )}
          </button>
          <button type="button" onClick={next} disabled={!nextEntry} title={t('next.nextTitle')} className={`${buttonClass} ${layout.stacked || !hasInfo ? 'flex-1' : ''}`}>
            {layout.shortLabels ? (
              <Icon name="next" size="2.25rem" />
            ) : (
              <span className="flex items-center justify-center gap-1">
                {t('next.next')} <Icon name="next" />
              </span>
            )}
          </button>
        </div>
      ) : takeoverElsewhere ? null : (
        <MasterTakeoverButton className="min-h-touch rounded-control bg-control-strong px-4 font-semibold text-ink [@media(hover:hover)]:hover:bg-control-strong-hover" />
      )}
    </div>
  )
}

export function NextSongConfigPanel({
  config,
  onChange,
}: {
  config: NextSongConfig
  onChange: (next: NextSongConfig) => void
}) {
  const { t } = useTranslation('widgets')
  return (
    <SizeRatioSlider
      label={t('w.size')}
      ratio={config.sizeRatio ?? DEFAULT_SIZE_RATIO}
      onChange={(sizeRatio) => onChange({ ...config, sizeRatio })}
    />
  )
}
