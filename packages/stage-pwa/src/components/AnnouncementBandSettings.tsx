import { useState } from 'react'
import { useBandSettingsStore } from '../store/useBandSettingsStore'
import { useWorkspaceStore } from '../store/useWorkspaceStore'
import { bandAnnouncementSettings } from '../lib/speechVoices'
import { AnnouncementTextsDialog } from './AnnouncementTextsDialog'
import { SummaryRow, Switch } from './ui'
import { useTranslation } from 'react-i18next'

/**
 * System → Band: the band's announcements (#63) - a function of StageBoard, switched here (2026-11-30; it used to be "installing" a plug-in).
 * The switch and the texts are band settings (admins only); whether this one device speaks them is in the dialog.
 */
export function AnnouncementBandSettings() {
  const { t } = useTranslation('addons')
  const band = useBandSettingsStore((state) => state.settings)
  const save = useBandSettingsStore((state) => state.save)
  const isAdmin = useWorkspaceStore((state) => state.workspaces.find((w) => w.id === state.activeWorkspaceId)?.isAdmin ?? false)
  const settings = bandAnnouncementSettings(band)
  const [open, setOpen] = useState(false)

  return (
    <section aria-label={t('ann.band')} className="space-y-2">
      <h2 className="text-xs font-bold uppercase tracking-widest text-ink-faint">{t('ann.band')}</h2>
      {!isAdmin && <p className="text-sm text-ink-faint">{t('ann.adminOnly')}</p>}
      <Switch
        label={t('ann.bandSwitch')}
        info={t('ann.bandSwitchInfo')}
        checked={settings.enabled}
        disabled={!isAdmin}
        onChange={(enabled) => void save({ ...band, announcements: { ...settings, enabled } })}
      />
      {settings.enabled && <SummaryRow label={t('ann.band')} summary={t('ann.bandOpen')} onOpen={() => setOpen(true)} />}
      {open && <AnnouncementTextsDialog onClose={() => setOpen(false)} />}
    </section>
  )
}
