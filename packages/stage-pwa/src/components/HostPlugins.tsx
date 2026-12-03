import { useTranslation } from 'react-i18next'
import { useHostCapabilities } from '../lib/useHostCapabilities'
import { installableCatalog, pluginName } from '../lib/pluginCatalog'
import { useDialogStore } from '../store/useDialogStore'
import { useAndroidHostStore } from '../store/useAndroidHostStore'
import { usePluginsStore } from '../store/usePluginsStore'
import { HelperInstall } from './HelperInstall'
import { Badge, Button } from './ui'

/**
 * The host plugins at the host on the stage map (Marco, 2026-11-07, docs/25 §6): download tool,
 * stem separation, voices … - installable only where this host can run them, greyed out with what
 * it lacks where not (an Android host: none of the heavy ones). Installing is the same as in
 * System → Add-ons; only the admin installs.
 */
export function HostPlugins({ canInstall }: { canInstall: boolean }) {
  const { t } = useTranslation('hardware')
  const installed = usePluginsStore((state) => state.installed)
  const install = usePluginsStore((state) => state.install)
  const uninstall = usePluginsStore((state) => state.uninstall)
  const confirm = useDialogStore((state) => state.confirm)
  const caps = useHostCapabilities()
  // This device is the host (a tablet host): an add-on's helper app belongs on it, so the box offers it here (#769).
  const thisIsHost = useAndroidHostStore((state) => state.running)
  if (caps === 'loading') return null
  const catalog = installableCatalog()
  return (
    <div className="flex flex-col gap-2">
      <span className="text-base font-semibold">{t('hostPlugins.title')}</span>
      {caps === null ? (
        <p className="text-base text-ink-muted">{t('hostPlugins.unknown')}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {caps.plugins.flatMap((p) => {
            // An add-on the band installed from a repository is listed like a built-in one (#769).
            const band = installed.find((i) => i.id === p.id)
            const entry = catalog.find((c) => c.id === p.id) ?? band
            if (!entry) return []
            const isInstalled = band !== undefined
            return [
              <li key={p.id} className={`flex flex-wrap items-center gap-2 ${p.available || isInstalled ? '' : 'opacity-60'}`}>
                <span className="min-w-0 flex-1 text-base">{pluginName(entry)}</span>
                {isInstalled && <Badge tone="accent">{t('hostPlugins.installed')}</Badge>}
                {!p.available && <span className="text-base text-ink-muted">{t('hostPlugins.cannot', { needs: p.needs ?? '?' })}</span>}
                {!p.available && p.note && <p className="basis-full text-sm text-ink-muted">{p.note}</p>}
                {thisIsHost && band?.enabled && <div className="basis-full"><HelperInstall plugin={band} /></div>}
                {canInstall && !isInstalled && p.available && <Button onClick={() => void install({ ...entry, enabled: true, installedAt: Date.now() })}>{t('hostPlugins.install')}</Button>}
                {canInstall && isInstalled && (
                  <Button
                    variant="quiet"
                    onClick={async () => {
                      if (await confirm(t('hostPlugins.removeConfirm', { name: pluginName(entry) }), { danger: true, confirmLabel: t('hostPlugins.remove') })) void uninstall(p.id)
                    }}
                  >
                    {t('hostPlugins.remove')}
                  </Button>
                )}
              </li>,
            ]
          })}
        </ul>
      )}
    </div>
  )
}
