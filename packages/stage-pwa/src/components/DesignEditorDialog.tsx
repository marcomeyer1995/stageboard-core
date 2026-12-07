import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { lookOf, type OwnDesign, type ThemeId } from '../lib/ownDesigns'
import { useDialogStore } from '../store/useDialogStore'
import { useOwnDesignsStore } from '../store/useOwnDesignsStore'
import { THEMES, useThemeStore } from '../store/useThemeStore'
import { AccentPicker } from './AccentPicker'
import { BackgroundSettings } from './BackgroundSettings'
import { LookSettings } from './LookSettings'
import { Button, Dialog, Field } from './ui'

/**
 * The design editor (#1077, docs/15 §8): an own design's name, backgrounds (brightness and tint), accent colour, corners, shadows,
 * contrast and font - everything a design draws. A new design starts as a copy of the design shown (Marco, 2026-12-07: no base to
 * pick - everything shown is a starting value); `base`, the built-in design it was copied from, only keeps what is left unchanged. The whole app shows the design while it is edited; "Speichern" stores it in the band (every
 * member can pick it) and chooses it on this device, "Abbrechen" goes back to what was shown before.
 */
export function DesignEditorDialog({ initial, isNew, onClose }: { initial: OwnDesign; isNew: boolean; onClose: () => void }) {
  const { t } = useTranslation('system')
  const [draft, setDraft] = useState<OwnDesign>(initial)
  const [saving, setSaving] = useState(false)
  const name = draft.name.trim()
  const baseLabel = (id: ThemeId) => (id === 'default' ? t('theme.default') : THEMES.find((theme) => theme.id === id)!.label)

  // Draw the design being edited - the whole app is the preview.
  const look = JSON.stringify(lookOf(draft))
  useEffect(() => {
    useThemeStore.getState().preview(JSON.parse(look))
  }, [look])
  useEffect(() => () => useThemeStore.getState().preview(null), [])

  const save = async () => {
    setSaving(true)
    const design = { ...draft, name }
    try {
      await useOwnDesignsStore.getState().save(design)
      useThemeStore.getState().selectOwn(design)
      onClose()
    } finally {
      setSaving(false)
    }
  }

  const remove = async () => {
    const sure = await useDialogStore.getState().confirm(t('designs.deleteConfirm', { name: initial.name, base: baseLabel(initial.base) }), {
      title: t('designs.deleteTitle'),
      confirmLabel: t('designs.delete'),
      danger: true,
    })
    if (!sure) return
    await useOwnDesignsStore.getState().remove(initial.id)
    if (useThemeStore.getState().own?.id === initial.id) useThemeStore.getState().selectBuiltIn(initial.base)
    onClose()
  }

  return (
    <Dialog
      title={isNew ? t('designs.newTitle') : t('designs.editTitle')}
      onClose={onClose}
      closeOnBackdrop={false}
      actions={
        <>
          <Button onClick={onClose}>{t('designs.cancel')}</Button>
          <Button variant="primary" disabled={!name || saving} onClick={() => void save()}>
            {t('designs.save')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-5">
        <Field label={t('designs.name')} placeholder={t('designs.namePlaceholder')} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} hint={t('designs.bandNote')} />
        <BackgroundSettings base={draft.base} background={draft.background} tint={draft.tint} onChange={(change) => setDraft({ ...draft, ...change })} />
        <div className="flex flex-col gap-1">
          <p className="text-sm font-semibold text-ink-soft">{t('theme.accent')}</p>
          <AccentPicker base={draft.base} value={draft.accent} onChange={(accent) => setDraft({ ...draft, accent })} />
        </div>
        <LookSettings base={draft.base} value={draft} onChange={(change) => setDraft({ ...draft, ...change })} />
        {!isNew && (
          <Button variant="danger" icon="delete" onClick={() => void remove()}>
            {t('designs.delete')}
          </Button>
        )}
      </div>
    </Dialog>
  )
}
