import { useRef, useState, type PointerEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { fromWheel, inkOn, toWheel, type Rgb } from '../lib/accentColour'
import { accentInDesign } from '../store/useThemeStore'
import { Button, Dialog } from './ui'

const css = (c: Rgb) => `rgb(${c.join(' ')})`
const same = (a: Rgb, b: Rgb) => a.every((v, i) => v === b[i])

/**
 * One's own accent colour from a colour wheel (#1077, Marco 2026-12-07): the hue around, white in the middle. Dragging happens only
 * in this dialog - on the scrolling settings page a finger brushing over it would change the colour. The preview shows the colour as
 * it will look in this design, and says so when it had to be made darker or lighter to stand out.
 */
export function ColourWheelDialog({
  initial,
  onClose,
  onApply,
  title,
  preview = accentInDesign,
}: {
  initial: Rgb
  onClose: () => void
  onApply: (colour: Rgb) => void
  /** Otherwise "Eigene Farbe". */
  title?: string
  /** How the colour shows (the accent: fitted to the design; a tint: the cards it colours). */
  preview?: (colour: Rgb) => Rgb
}) {
  const { t } = useTranslation('system')
  const [spot, setSpot] = useState(() => toWheel(initial))
  const wheel = useRef<HTMLDivElement>(null)
  const dragging = useRef(false)

  const colour = fromWheel(spot.hue, spot.saturation)
  const shown = preview(colour)
  const fitted = preview === accentInDesign && !same(shown, colour)

  function pick(e: PointerEvent<HTMLDivElement>) {
    const box = wheel.current?.getBoundingClientRect()
    if (!box || box.width === 0) return
    const x = e.clientX - (box.left + box.width / 2)
    const y = e.clientY - (box.top + box.height / 2)
    const radius = box.width / 2
    // 0° at the top, clockwise - as the conic gradient below runs.
    const hue = ((Math.atan2(x, -y) * 180) / Math.PI + 360) % 360
    setSpot({ hue, saturation: Math.min(1, Math.hypot(x, y) / radius) })
  }

  const angle = (spot.hue * Math.PI) / 180
  const markerX = 50 + Math.sin(angle) * spot.saturation * 50
  const markerY = 50 - Math.cos(angle) * spot.saturation * 50

  return (
    <Dialog
      title={title ?? t('theme.wheelTitle')}
      onClose={onClose}
      actions={
        <>
          <Button onClick={onClose}>{t('cancel')}</Button>
          <Button variant="primary" onClick={() => onApply(colour)}>
            {t('theme.apply')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col items-center gap-4">
        <div
          ref={wheel}
          role="slider"
          aria-label={t('theme.wheel')}
          aria-valuemin={0}
          aria-valuemax={359}
          aria-valuenow={Math.round(spot.hue)}
          tabIndex={0}
          onPointerDown={(e) => {
            dragging.current = true
            e.currentTarget.setPointerCapture(e.pointerId)
            pick(e)
          }}
          onPointerMove={(e) => dragging.current && pick(e)}
          onPointerUp={() => (dragging.current = false)}
          onPointerCancel={() => (dragging.current = false)}
          onKeyDown={(e) => {
            // Keys turn the hue (← →) and move between white and the full colour (↑ ↓).
            const turn = { ArrowLeft: -5, ArrowRight: 5 }[e.key]
            const reach = { ArrowDown: -0.05, ArrowUp: 0.05 }[e.key]
            if (turn === undefined && reach === undefined) return
            e.preventDefault()
            setSpot((was) => ({ hue: (was.hue + (turn ?? 0) + 360) % 360, saturation: Math.min(1, Math.max(0, was.saturation + (reach ?? 0))) }))
          }}
          className="relative aspect-square w-64 max-w-full touch-none select-none rounded-full"
          style={{
            background:
              'radial-gradient(closest-side, #fff, rgba(255,255,255,0)), conic-gradient(#f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00)',
          }}
        >
          <span
            aria-hidden
            className="pointer-events-none absolute h-8 w-8 -translate-x-1/2 -translate-y-1/2 rounded-full border-4 shadow-sb"
            style={{ left: `${markerX}%`, top: `${markerY}%`, backgroundColor: css(colour), borderColor: "#fff" }}
          />
        </div>
        <div
          className="flex min-h-form w-full items-center justify-center rounded-control px-4 text-base font-semibold"
          style={{ backgroundColor: css(shown), color: css(inkOn(shown)) }}
        >
          {t('theme.preview')}
        </div>
        {fitted && <p className="text-sm text-ink-muted">{t('theme.fitted')}</p>}
      </div>
    </Dialog>
  )
}
