import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { NotSealedError, readBackupHead, restoreBandFromScratch } from '../lib/bandBackupDevice'
import { WrongBandCodeError } from '../lib/workspaceSnapshot'
import type { WorkspaceSnapshot } from '../lib/workspaceSnapshot'
import { useWorkspaceStore } from '../store/useWorkspaceStore'
import { Button } from './ui'
import { INPUT } from './ui/styles'

/**
 * "Backup" on the join screen (#1126, Marco 2026-12-10): a band set up again from its backup file on a fresh device - the band
 * code is the only barrier. Pick the file, see whose band it is, type the band code: the band, its logins and PINs and its audio
 * land on this device, without a host. Switching a host on for it later asks whether to repair the band or make a fresh copy.
 * `file`: a backup already picked - another band's, refused under System → Band, set up as a band of its own.
 */
export function RestoreBackupTab({ file: given }: { file?: File } = {}) {
  const { t } = useTranslation('band')
  const workspaces = useWorkspaceStore((state) => state.workspaces)
  const addRestoredWorkspace = useWorkspaceStore((state) => state.addRestoredWorkspace)
  const fileInput = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<File | null>(null)
  const [head, setHead] = useState<WorkspaceSnapshot | null>(null)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (given) void pick(given)
    // Once per file handed in.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [given])

  async function pick(picked: File) {
    setError(null)
    setStatus(null)
    setHead(null)
    setFile(null)
    try {
      const read = await readBackupHead(picked)
      if (!read.sealed) {
        setError(t('join.backupNotSealed'))
        return
      }
      if (workspaces.some((w) => w.id === read.workspaceId)) {
        setError(t('join.backupAlreadyHere', { band: read.bandName ?? read.workspaceId }))
        return
      }
      setFile(picked)
      setHead(read)
    } catch (err) {
      setError(err instanceof Error ? err.message : t('snapshot.restoreFailed'))
    }
  }

  async function restore() {
    if (!file || !code.trim() || busy) return
    setBusy(true)
    setError(null)
    setStatus(t('snapshot.restoring'))
    try {
      const band = await restoreBandFromScratch(file, code, (done) => setStatus(t('snapshot.restoringAudio', { done })))
      addRestoredWorkspace(band.workspaceId, band.name)
    } catch (err) {
      setStatus(null)
      if (err instanceof WrongBandCodeError) setError(t('join.backupWrongCode'))
      else if (err instanceof NotSealedError) setError(t('join.backupNotSealed'))
      else setError(err instanceof Error ? err.message : t('snapshot.restoreFailed'))
    } finally {
      setBusy(false)
    }
  }

  const savedAt = head ? new Date(head.exportedAt) : null
  return (
    <div className="space-y-3" data-restore-backup>
      <p className="text-sm text-ink-muted">{t('join.backupHint')}</p>
      <Button fullWidth onClick={() => fileInput.current?.click()} disabled={busy}>
        {head ? t('join.backupOther') : t('join.backupPick')}
      </Button>
      <input
        ref={fileInput}
        type="file"
        accept="application/zip,.zip,application/json,.json"
        className="hidden"
        aria-label={t('join.backupPick')}
        onChange={(e) => {
          const picked = e.target.files?.[0]
          e.target.value = ''
          if (picked) void pick(picked)
        }}
      />
      {head && (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void restore()
          }}
          className="space-y-3"
        >
          <p className="rounded-container border border-line bg-surface px-4 py-3 text-base">
            <span className="font-bold">{head.bandName ?? head.workspaceId}</span>
            {savedAt && !Number.isNaN(savedAt.getTime()) && (
              <span className="block text-sm text-ink-muted">
                {head.exportedBy
                  ? t('join.backupSavedBy', { date: savedAt.toLocaleString(), name: head.exportedBy })
                  : t('join.backupSaved', { date: savedAt.toLocaleString() })}
              </span>
            )}
          </p>
          <input
            value={code}
            onChange={(e) => setCode(e.target.value)}
            inputMode="numeric"
            autoComplete="off"
            placeholder={t('join.backupCode')}
            aria-label={t('join.backupCode')}
            className={`h-form w-full px-3 text-base ${INPUT}`}
          />
          <Button variant="primary" fullWidth type="submit" disabled={busy || !code.trim()}>
            {busy ? '…' : t('join.backupRestore')}
          </Button>
        </form>
      )}
      {status && <p className="text-sm text-ink-muted">{status}</p>}
      {error && <p className="text-sm text-warn">{error}</p>}
    </div>
  )
}
