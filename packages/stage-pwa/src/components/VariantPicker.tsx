import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Icon } from './Icon'
import { Dialog, MENU_ROW, choiceRow, type MenuAction } from './ui'
import { CONTROL, DISABLED, FOCUS, HOVER } from './ui/styles'

export interface VariantChoice {
  id: string
  label: string
  isDefault: boolean
}

/**
 * The variant the editor works on, beside the song's title in its header (#1104) - every tab
 * belongs to it. One tap opens the list of variants (the current one yellow, docs/15 D7) and below
 * it what can be done with variants: new, rename, make default, delete.
 */
export function VariantPicker({
  variants,
  currentId,
  currentLabel,
  onPick,
  actions,
}: {
  variants: readonly VariantChoice[]
  currentId: string
  /** The open variant's name as edited - also for one not saved yet. */
  currentLabel: string
  onPick: (variantId: string) => void
  actions: MenuAction[]
}) {
  const { t } = useTranslation(['editor', 'common'])
  const [open, setOpen] = useState(false)
  const normal = actions.filter((action) => !action.danger)
  const danger = actions.filter((action) => action.danger)
  const name = (choice: { label: string; isDefault: boolean }) => (choice.isDefault ? t('editor:variantDefault', { name: choice.label }) : choice.label)
  const unsaved = !variants.some((v) => v.id === currentId)
  const actionRow = (action: MenuAction) => (
    <button
      key={action.label}
      type="button"
      disabled={action.disabled}
      onClick={() => {
        setOpen(false)
        action.onClick()
      }}
      className={`${MENU_ROW} gap-3 ${action.danger ? 'text-danger' : 'text-ink'}`}
    >
      <Icon name={action.icon} size="1.2em" />
      {action.label}
    </button>
  )

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={`flex min-h-form min-w-0 items-center gap-2 rounded-control bg-control px-3 text-base font-normal text-ink ${CONTROL} ${FOCUS} ${HOVER} ${DISABLED}`}
      >
        <span className="text-ink-faint">{t('editor:variant')}:</span>
        <span className="min-w-0 truncate">{unsaved ? t('editor:variantNew', { name: currentLabel }) : currentLabel}</span>
        <Icon name="down" size="1.1em" className="flex-none text-ink-faint" />
      </button>
      {open && (
        <Dialog title={t('editor:variant')} size="s" closeLabel={t('common:actions.cancel')} onClose={() => setOpen(false)}>
          <div className="flex flex-col gap-2" role="group" aria-label={t('editor:variant')}>
            {unsaved && (
              <button type="button" aria-current="true" className={choiceRow(true)} onClick={() => setOpen(false)}>
                {t('editor:variantNew', { name: currentLabel })}
              </button>
            )}
            {variants.map((variant) => (
              <button
                key={variant.id}
                type="button"
                aria-current={variant.id === currentId ? 'true' : undefined}
                onClick={() => {
                  setOpen(false)
                  if (variant.id !== currentId) onPick(variant.id)
                }}
                className={choiceRow(variant.id === currentId)}
              >
                {name(variant)}
              </button>
            ))}
          </div>
          {normal.length > 0 && <div className="flex flex-col gap-2 border-t border-line pt-3">{normal.map(actionRow)}</div>}
          {danger.length > 0 && <div className="flex flex-col gap-2 border-t border-line pt-3">{danger.map(actionRow)}</div>}
        </Dialog>
      )}
    </>
  )
}
