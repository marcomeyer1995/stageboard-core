import { useTranslation } from 'react-i18next'
import { runAutoBackup } from '../lib/autoBackup'
import { isNativeApp, pickBackupFolder } from '../lib/native'
import { useAutoBackupStore } from '../store/useAutoBackupStore'
import { useDialogStore } from '../store/useDialogStore'
import { Button, Field, StatusDot, Switch } from './ui'

/**
 * This device's automatic backup (#363, Marco 2026-12-10: "so I don't forget it"): a folder chosen once, a time, how many stay.
 * Every band this device holds is written there daily as the band ZIP. Set per device: one or two devices are enough. Android
 * app only - a browser tab cannot write into a folder.
 */
export function AutoBackupSettings() {
  const { t } = useTranslation('band')
  const auto = useAutoBackupStore()
  const alert = useDialogStore((state) => state.alert)
  if (!isNativeApp()) return null

  async function chooseFolder() {
    try {
      const folder = await pickBackupFolder()
      if (folder) auto.setFolder(folder)
    } catch (error) {
      await alert(t('autoBackup.folderFailed', { error: error instanceof Error ? error.message : String(error) }))
    }
  }

  const error = auto.lastError === 'folder' ? t('autoBackup.folderMissing') : auto.lastError
  const dot = !auto.enabled || !auto.folder ? 'off' : error ? 'error' : !auto.lastSuccessAt || auto.missingAudio.length > 0 ? 'warning' : 'ok'
  return (
    <div className="flex flex-col gap-3 border-t border-line pt-3" data-auto-backup>
      <Switch
        label={t('autoBackup.label')}
        description={t('autoBackup.hint')}
        checked={auto.enabled && auto.folder !== null}
        disabled={!auto.folder}
        onChange={(on) => auto.setEnabled(on)}
      />
      <div className="flex flex-wrap items-center gap-3">
        <p className="min-w-0 flex-1 truncate text-base">{auto.folder ? auto.folder.name : t('autoBackup.noFolder')}</p>
        <Button onClick={() => void chooseFolder()}>{auto.folder ? t('autoBackup.otherFolder') : t('autoBackup.chooseFolder')}</Button>
      </div>
      {auto.folder && (
        <>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('autoBackup.time')} type="time" value={auto.dailyAt} onChange={(e) => auto.setDailyAt(e.target.value || '03:00')} />
            <Field
              label={t('autoBackup.keep')}
              type="number"
              inputMode="numeric"
              min={1}
              max={60}
              value={auto.keep}
              onChange={(e) => auto.setKeep(Math.min(60, Math.max(1, Number(e.target.value) || 1)))}
            />
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <StatusDot status={dot} />
            <p className={`min-w-0 flex-1 text-base ${error ? 'text-danger' : 'text-ink-muted'}`}>
              {auto.running
                ? t('autoBackup.running')
                : error
                  ? t('autoBackup.failed', { error })
                  : auto.lastSuccessAt
                    ? t('autoBackup.last', { when: new Date(auto.lastSuccessAt).toLocaleString() })
                    : t('autoBackup.never')}
            </p>
            <Button variant="primary" disabled={auto.running} onClick={() => void runAutoBackup()}>
              {t('autoBackup.now')}
            </Button>
          </div>
          {!error && auto.missingAudio.length > 0 && (
            <p className="text-base text-warn">{t('autoBackup.missingAudio', { count: auto.missingAudio.length, names: auto.missingAudio.slice(0, 5).join(', ') })}</p>
          )}
        </>
      )}
    </div>
  )
}
