import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { PluginInstallation } from 'shared-types'
import { hostText } from '../lib/hostMessage'
import { getHostUrl } from '../lib/hostUrl'
import { findHelper, HelperError, helperApkUrl, helperState, installHelper, type HelperState } from '../lib/nativeHelper'
import { pluginName } from '../lib/pluginCatalog'
import { useDialogStore } from '../store/useDialogStore'
import { Badge, Button } from './ui'

/**
 * An add-on's Android helper on this device (#764): nothing while it is there and trusted; otherwise what is wrong and, when the add-on's release
 * brings the APK, a button that installs it - downloaded from the host, checked before Android's installer opens. Checked again whenever the app
 * comes back to the front (after the installer).
 */
export function HelperInstall({ plugin }: { plugin: PluginInstallation }) {
  const { t } = useTranslation('addons')
  const confirm = useDialogStore((state) => state.confirm)
  const alert = useDialogStore((state) => state.alert)
  const android = plugin.helpers?.android
  const [state, setState] = useState<HelperState>('none')
  const [busy, setBusy] = useState(false)

  const check = useCallback(async () => {
    setState(helperState(android, android ? await findHelper(plugin.id) : null))
  }, [android, plugin.id])

  useEffect(() => {
    void check()
    const onVisible = () => {
      if (document.visibilityState === 'visible') void check()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [check])

  if (state === 'none' || state === 'ok' || !android) return null
  const url = helperApkUrl(getHostUrl(), plugin)

  const run = async () => {
    if (!url) return
    // The size before anything is downloaded - the host knows it from the release.
    const bytes = Number((await fetch(url, { method: 'HEAD' }).catch(() => null))?.headers.get('content-length') ?? 0)
    const size = bytes > 0 ? ` (${(bytes / 1e6).toFixed(1)} MB)` : ''
    if (!(await confirm(t('helperApp.confirm', { name: pluginName(plugin), package: android.package, size }), { confirmLabel: t('helperApp.install') }))) return
    setBusy(true)
    try {
      await installHelper(url, android)
    } catch (err) {
      void alert(hostText({ messageCode: err instanceof HelperError ? err.code : 'helper.downloadFailed', message: String(err) }) ?? String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <Badge tone="warning">{t(`helperApp.${state}`)}</Badge>
      {url ? (
        <Button onClick={() => void run()} disabled={busy}>
          {state === 'missing' ? t('helperApp.install') : t('helperApp.update')}
        </Button>
      ) : (
        <p className="text-sm text-ink-faint">{t('helperApp.byHand')}</p>
      )}
    </div>
  )
}
