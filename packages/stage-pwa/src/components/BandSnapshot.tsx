import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useDialogStore } from '../store/useDialogStore'
import { deriveSyncStatus, useSyncStore } from '../store/useSyncStore'
import { useWorkspaceStore } from '../store/useWorkspaceStore'
import { MissingAudioError } from '../lib/workspaceSnapshot'
import { restoreBandBackup, saveBandBackup } from '../lib/bandBackupDevice'
import { WrongBandError } from '../lib/workspaceSnapshot'
import { Button } from './ui'
import { RestoreBackupTab } from './RestoreBackupTab'
import { AutoBackupSettings } from './AutoBackupSettings'
import { useActiveProfile } from '../lib/useActiveProfile'

/**
 * The band as a file (#1097): every device holds the whole band (core principle 1), so any of them
 * writes the backup - its data, and every track and stem from its cache or the host (lib/bandBackup.ts). Download for everyone;
 * restoring merges the file into the band for every device, so only an admin. A hint when this
 * device is not in step with the host: the file holds only what it has.
 */
export function BandSnapshot() {
  const { t } = useTranslation('band')
  const workspace = useWorkspaceStore((state) => state.workspaces.find((w) => w.id === state.activeWorkspaceId))
  const syncStatus = useSyncStore((state) => deriveSyncStatus(state.streams, state.browserOffline))
  const confirm = useDialogStore((state) => state.confirm)
  const profile = useActiveProfile()
  const [status, setStatus] = useState<string | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  // A backup of another band, to set up as a band of its own (#1126): the same steps as on the join screen.
  const [otherBand, setOtherBand] = useState<File | null>(null)
  if (!workspace) return null
  const workspaceId = workspace.id
  const bandName = workspace.name

  async function download() {
    setStatus(t('snapshot.creating'))
    try {
      const saved = await saveBandBackup(workspaceId, { bandName, exportedBy: profile?.name }, (done, total) => setStatus(t('snapshot.progress', { done, total })))
      setStatus(saved ? t('snapshot.downloaded') : t('snapshot.cancelled'))
    } catch (err) {
      if (err instanceof MissingAudioError) setStatus(t('snapshot.missingAudio', { count: err.missing.length, names: err.missing.slice(0, 5).map((a) => a.name).join(', ') }))
      else setStatus(err instanceof Error ? err.message : t('snapshot.failed'))
    }
  }

  async function restore(file: File) {
    if (!(await confirm(t('snapshot.restoreConfirm', { file: file.name }), { confirmLabel: t('snapshot.restore') }))) return
    setOtherBand(null)
    setStatus(t('snapshot.restoring'))
    try {
      const result = await restoreBandBackup(file, workspaceId, (done) => setStatus(t('snapshot.restoringAudio', { done })))
      setStatus(result.notOnHost > 0 ? t('snapshot.restoredNotOnHost', { count: result.notOnHost }) : t('snapshot.restored', { count: result.audio }))
    } catch (err) {
      if (err instanceof WrongBandError) {
        setStatus(null)
        const refused = err.bandName ? t('snapshot.wrongBand', { band: err.bandName, here: bandName }) : t('snapshot.wrongBandUnnamed', { here: bandName })
        if (await confirm(`${refused}\n\n${t('snapshot.ownBandAsk')}`, { title: t('snapshot.wrongBandTitle'), confirmLabel: t('snapshot.ownBand') })) setOtherBand(file)
        return
      }
      setStatus(err instanceof Error ? err.message : t('snapshot.restoreFailed'))
    }
  }

  return (
    <div className="flex flex-col gap-2">
      {syncStatus !== 'idle' && <p className="text-base text-warn">{t('snapshot.notInStep')}</p>}
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="primary" onClick={() => void download()}>
          {t('snapshot.download')}
        </Button>
        {workspace.isAdmin && (
          <>
            <Button onClick={() => fileInput.current?.click()}>{t('snapshot.restoreFile')}</Button>
            <input
              ref={fileInput}
              type="file"
              accept="application/zip,.zip,application/json,.json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0]
                e.target.value = ''
                if (file) void restore(file)
              }}
            />
          </>
        )}
      </div>
      {status && <p className="text-base text-ink-muted">{status}</p>}
      {otherBand && <RestoreBackupTab file={otherBand} />}
      <AutoBackupSettings />
    </div>
  )
}
