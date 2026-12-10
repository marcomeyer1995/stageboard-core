import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { handOverRestoredAudio, switchOnRestoredBand, type RestoredBandMode, type SwitchOnResult } from '../lib/restoredBand'
import { useDialogStore } from '../store/useDialogStore'
import { Button } from './ui'

/**
 * A band set up again from its backup has no host (#1126). Switching this device's host on decides what it becomes (Marco,
 * 2026-12-10): repair the band - old devices come back and merge - or a fresh copy that old devices never touch.
 */
export function RestoredBandHost({ workspaceId, bandName, connected }: { workspaceId: string; bandName: string; connected: boolean }) {
  const { t } = useTranslation('band')
  const confirm = useDialogStore((state) => state.confirm)
  const alert = useDialogStore((state) => state.alert)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState<string | null>(null)

  async function switchOn(mode: RestoredBandMode) {
    const question = mode === 'repair' ? t('restored.repairConfirm', { band: bandName }) : t('restored.freshConfirm', { band: bandName })
    if (!(await confirm(question, { confirmLabel: mode === 'repair' ? t('restored.repair') : t('restored.fresh') }))) return
    setStatus(t('restored.starting'))
    await run(() => switchOnRestoredBand(workspaceId, mode, onUploaded))
  }

  const onUploaded = (uploaded: number) => setStatus(t('restored.uploading', { count: uploaded }))

  // The box goes once the audio is over (`restored` cleared), so the result comes as a dialog.
  async function run(step: () => Promise<SwitchOnResult>) {
    setBusy(true)
    const result = await step()
    setBusy(false)
    setStatus(null)
    if (!result.ok) await alert(t('restored.failed', { error: result.error }))
    else await alert(result.missing > 0 ? t('restored.doneMissing', { count: result.uploaded, missing: result.missing }) : t('restored.done', { count: result.uploaded }))
  }

  // Switched on, but the audio is not over yet (the app was closed mid-upload): go on with it.
  if (connected) {
    return (
      <div className="space-y-3 rounded-container border border-line bg-surface p-4" data-restored-band>
        <p className="text-base">{t('restored.audioPending')}</p>
        <Button variant="primary" fullWidth disabled={busy} onClick={() => void run(() => handOverRestoredAudio(workspaceId, onUploaded))}>
          {t('restored.handOver')}
        </Button>
        {status && <p className="text-sm text-ink-muted">{status}</p>}
      </div>
    )
  }

  return (
    <div className="space-y-3 rounded-container border border-line bg-surface p-4" data-restored-band>
      <p className="text-base">{t('restored.info')}</p>
      <div className="space-y-1">
        <Button variant="primary" fullWidth disabled={busy} onClick={() => void switchOn('repair')}>
          {t('restored.repair')}
        </Button>
        <p className="text-sm text-ink-muted">{t('restored.repairHint')}</p>
      </div>
      <div className="space-y-1">
        <Button fullWidth disabled={busy} onClick={() => void switchOn('fresh')}>
          {t('restored.fresh')}
        </Button>
        <p className="text-sm text-ink-muted">{t('restored.freshHint')}</p>
      </div>
      {status && <p className="text-sm text-ink-muted">{status}</p>}
    </div>
  )
}
