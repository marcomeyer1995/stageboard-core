import { pluginName } from '../lib/pluginCatalog'
import { CAPABILITIES, HEALTH_TIMEOUT_MS, type PluginInstallation } from 'shared-types'
import { usePluginsStore } from '../store/usePluginsStore'
import { useHostNow } from '../lib/useNow'
import { HostBackupTargets } from './HostBackupTargets'
import { Badge } from './ui'
import { useTranslation } from 'react-i18next'

/** Same look as the "Sicherung des Hosts" heading above it (ui Section). */
const SUBHEADING = 'text-xs font-bold uppercase tracking-widest text-ink-faint'

/**
 * A focused view of just the band's backup-capability plugin(s), for the "gated built-in
 * mode" version of Backup (docs/02): StageBoard itself never triggers a backup, it only
 * shows whether a backup plugin is installed and currently reachable. Deliberately not a
 * duplicate of PluginManager's full install/enable/remove flow - that's still the one
 * place to actually manage plugins - this is a status view, reached only when a backup
 * capability already exists to report on (see availableModes in lib/modes.ts).
 */
export function BackupManager() {
  const { t } = useTranslation('system')
  const installed = usePluginsStore((state) => state.installed)
  const health = usePluginsStore((state) => state.health)
  // `lastSeenAt` is the Host's stamp - compared in its time, not this device's (the Fire's clock
  // runs 18 s fast: every add-on read "Heartbeat veraltet", 2026-11-14).
  const now = useHostNow()

  const backupPlugins = installed.filter((plugin) =>
    plugin.capabilities.includes(CAPABILITIES.backup),
  )

  function healthLabel(plugin: PluginInstallation): string {
    if (plugin.runtime === 'device') return t('bk.onTablet')
    const entry = health.plugins[plugin.id]
    if (!entry) return t('bk.noHeartbeat')
    if (entry.status !== 'online') return entry.message ?? entry.status
    if (now - entry.lastSeenAt > HEALTH_TIMEOUT_MS) return t('bk.staleHeartbeat')
    return 'online'
  }

  return (
    // A part of System → Host (& Geräte) since the System split (2026-10-16), no tab of its own; the
    // card and its "Backup" heading come from there (SystemSettings Group).
    <div className="flex flex-col text-ink">
      <HostBackupTargets />

      {backupPlugins.length > 0 && <h4 className={`mb-2 mt-3 ${SUBHEADING}`}>{t('bk.plugins')}</h4>}
      <div className="space-y-2">
        {backupPlugins.map((plugin) => (
          <div
            key={plugin.id}
            className="flex flex-wrap items-center gap-3 rounded-container border border-line bg-surface px-4 py-3 shadow-sb"
          >
            <div className="flex-1">
              <p className="font-semibold">
                {pluginName(plugin)}{' '}
                <span className="text-xs font-normal text-ink-faint">v{plugin.version}</span>
              </p>
              <p className="text-xs text-ink-muted">{healthLabel(plugin)}</p>
            </div>
            <Badge tone={healthLabel(plugin) === 'online' ? 'accent' : 'neutral'}>{plugin.enabled ? t('bk.active') : t('bk.disabled')}</Badge>
          </div>
        ))}
      </div>

    </div>
  )
}
