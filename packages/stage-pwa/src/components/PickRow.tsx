import { useState } from 'react'
import { Icon } from './Icon'
import { Dialog, choiceRow } from './ui'
import { CONTROL, DISABLED, FOCUS, HOVER } from './ui/styles'
import { useTranslation } from 'react-i18next'

const ROW = `flex h-stage w-full items-center gap-3 bg-control px-4 text-left text-lg text-ink ${CONTROL}`
/** Read-only: plain text, no control surface - a filled row looks tappable (Marco 2026-12-08: the one band in the drawer looked like a band switch). */
const READ_ONLY_ROW = 'flex h-stage w-full items-center gap-3 text-lg text-ink'

export interface PickItem {
  id: string | null
  name: string
}

/**
 * One choice as a row in the ☰ drawer - the band, the setlist (Marco, 2026-10-16): tap it, pick
 * from a small list, the current one yellow; like "Ich bin". `readOnly` shows the name as plain text (no
 * list, no control surface); `locked` greys it out (a song is playing).
 */
export function PickRow({
  title,
  items,
  activeId,
  emptyName,
  onPick,
  readOnly = false,
  locked = false,
  lockedHint,
}: {
  /** "Band", "Setlist" - titles the list; the row shows only the name, its drawer group names it. */
  title: string
  items: readonly PickItem[]
  activeId: string | null
  /** Shown in the row when nothing is chosen. */
  emptyName?: string
  onPick: (id: string | null) => void
  readOnly?: boolean
  locked?: boolean
  lockedHint?: string
}) {
  const [picking, setPicking] = useState(false)
  const { t } = useTranslation(['menu', 'common'])
  const active = items.find((item) => item.id === activeId && item.id !== null)
  const label = (
    <span className="min-w-0 flex-1 truncate">
      {/* The group label beside the row already says it (Marco, 2026-10-17) - kept for screen readers. */}
      <span className="sr-only">{title}: </span>
      {active?.name ?? emptyName ?? t('menu:none')}
    </span>
  )

  if (readOnly) return <div className={READ_ONLY_ROW}>{label}</div>

  return (
    <>
      <button type="button" disabled={locked} title={locked ? lockedHint : undefined} onClick={() => setPicking(true)} className={`${ROW} ${FOCUS} ${HOVER} ${DISABLED}`}>
        {label}
        <Icon name="next" size="1.4rem" className="text-ink-faint" />
      </button>
      {/* Why it is greyed out, visible - a tooltip never shows on a touch screen (device test 2026-11-12). */}
      {locked && lockedHint && <p className="text-sm text-ink-faint">{lockedHint}</p>}
      {picking && (
        <Dialog title={title} size="s" closeLabel={t('common:actions.cancel')} onClose={() => setPicking(false)}>
          <div className="flex flex-col gap-2" role="group" aria-label={title}>
            {items.map((item) => (
              <button
                key={item.id ?? 'none'}
                type="button"
                aria-current={item.id === activeId ? 'true' : undefined}
                onClick={() => {
                  setPicking(false)
                  if (item.id !== activeId) onPick(item.id)
                }}
                className={choiceRow(item.id === activeId)}
              >
                {item.name}
              </button>
            ))}
          </div>
        </Dialog>
      )}
    </>
  )
}
