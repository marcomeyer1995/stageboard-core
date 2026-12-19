import { pluginName } from '../lib/pluginCatalog'
import { useState, type ComponentType } from 'react'
import { API_VERSION_MISMATCH_CODE, apiVersionFits, HEALTH_TIMEOUT_MS, type PluginInstallation } from 'shared-types'
import { usePluginsStore } from '../store/usePluginsStore'
import { capabilitiesLabel, catalogEntry, installableCatalog, isTestPlugin, pluginKind, type PluginKind } from '../lib/pluginCatalog'
import { availableUpdate, updatedInstallation } from '../lib/pluginUpdate'
import { useDialogStore } from '../store/useDialogStore'
import { useHostNow } from '../lib/useNow'
import { hostLacks, runsInTabletHost, useHostCapabilities } from '../lib/useHostCapabilities'
import { SpeechVoiceDialog } from './SpeechVoiceDialog'
import { AddonHelperHint } from './AddonHelperHint'
import { HelperInstall } from './HelperInstall'
import { RepositoryAddonInstall } from './RepositoryAddonInstall'
import { AddonCatalog } from './AddonCatalog'
import { textMatches } from '../lib/addonRepository'
import { useWorkspaceStore } from '../store/useWorkspaceStore'
import { ActionMenu, Badge, Button, Field, InfoHint, type MenuAction } from './ui'
import { useTranslation } from 'react-i18next'
import { Group, Page } from './SettingsLayout'

/** Plugins with band-wide settings of their own - opened with "Einstellungen" on their card. */
const SETTINGS: Record<string, ComponentType<{ onClose: () => void }>> = {
  'piper-speech': SpeechVoiceDialog,
}


/**
 * Plugins of one kind (System split, 2026-10-16): Add-ons get their own tab, gear drivers
 * sit under Bühnentechnik next to the devices they drive, the test stand-ins under Diagnose. Only
 * Add-ons is a page of its own; the other two are a part of their page.
 */
export function PluginManager({ kind = 'extensions' }: { kind?: PluginKind }) {
  const { t } = useTranslation('addons')
  const installed = usePluginsStore((state) => state.installed)
  const health = usePluginsStore((state) => state.health)
  const install = usePluginsStore((state) => state.install)
  const setEnabled = usePluginsStore((state) => state.setEnabled)
  const uninstall = usePluginsStore((state) => state.uninstall)
  const confirm = useDialogStore((state) => state.confirm)
  // `lastSeenAt` is the Host's stamp - compared in its time, not this device's (the Fire's clock
  // runs 18 s fast: every add-on read "Heartbeat veraltet", 2026-11-14).
  const now = useHostNow()
  const [settingsOf, setSettingsOf] = useState<string | null>(null)
  // Only the admin installs from a repository (docs/32 §13a) - the host refuses anyone else too.
  const workspaceId = useWorkspaceStore((state) => state.activeWorkspaceId)
  const isAdmin = useWorkspaceStore((state) => state.workspaces.find((w) => w.id === state.activeWorkspaceId)?.isAdmin ?? false)
  const Settings = settingsOf ? SETTINGS[settingsOf] : undefined
  const hostCaps = useHostCapabilities()
  // Search over everything on the page - installed, built in, the catalogue (#1035).
  const [query, setQuery] = useState('')
  const [picked, setPicked] = useState<{ repository: string; at: number } | null>(null)
  const matches = (plugin: { id: string; name: string; capabilities: readonly string[] }) => textMatches(query, [pluginName(plugin), plugin.id, capabilitiesLabel(plugin.capabilities)])

  function healthLabel(plugin: PluginInstallation): string {
    if (!apiVersionFits(plugin)) return t('apiVersionMismatch')
    if (plugin.runtime === 'device') return t('onTablet')
    // The host says it cannot run it (a tablet host: OSC, voices …) - that, not "no heartbeat - host offline?" (#769).
    const lacks = hostLacks(plugin, hostCaps)
    if (lacks) return t('notOnThisHost', { needs: lacks })
    if (runsInTabletHost(plugin, hostCaps)) return t('onTablet')
    const entry = health.plugins[plugin.id]
    if (!entry) return t('noHeartbeat')
    if (entry.status !== 'online') return entry.message === API_VERSION_MISMATCH_CODE ? t('apiVersionMismatch') : (entry.message ?? entry.status)
    if (now - entry.lastSeenAt > HEALTH_TIMEOUT_MS) return t('staleHeartbeat')
    return 'online'
  }

  const header = { title: t(`${kind}.title`), text: t(`${kind}.text`), empty: t(`${kind}.empty`) }
  const ofKind = installed.filter((plugin) => pluginKind(plugin) === kind)
  const mine = ofKind.filter(matches)
  const notInstalled = installableCatalog().filter((candidate) => pluginKind(candidate) === kind && !installed.some((plugin) => plugin.id === candidate.id) && matches(candidate))
  const page = kind === 'extensions'

  // Diagnose → test plugins: a plain section inside that page.
  if (!page) {
    return (
      <section aria-label={header.title} className="text-ink">
        <div className="mb-4 flex items-center gap-1">
          <h2 className="text-lg font-bold">{header.title}</h2>
          <InfoHint text={header.text} label={t('explain', { title: header.title })} />
        </div>
      <div className="mb-6 space-y-2">
        {mine.length === 0 && <p className="text-sm text-ink-faint">{ofKind.length === 0 ? header.empty : t('noMatch')}</p>}
        {mine.map((plugin) => (
          <div key={plugin.id} className={`flex items-start gap-2 rounded-container border border-line bg-surface px-4 py-3 shadow-sb ${plugin.enabled ? '' : 'opacity-60'}`}>
            {/* One row (Marco, 2026-11-14, #870): name, version, what it does and its state - on/off,
                settings and removal behind ⋯ (later also update, version check, repository, #852).
                Switched off stays visible: dimmed and "aus" in the status line. */}
            <div className="min-w-0 flex-1">
              <p className="font-semibold">
                {pluginName(plugin)} <span className="text-sm font-normal text-ink-faint">v{plugin.version}</span>{' '}
                {/* A stand-in that only logs (lib/pluginCatalog.ts TEST_PLUGIN_IDS) - never mistaken for the real thing. */}
                {isTestPlugin(plugin.id) && <Badge tone="warning">{t('testBadge')}</Badge>}
                {(() => {
                  const update = availableUpdate(plugin, catalogEntry(plugin.id))
                  return update && <Badge tone="accent">{update.from === update.to ? t('updateBadgeSame') : t('updateBadge', { to: update.to })}</Badge>
                })()}
              </p>
              <p className="text-sm text-ink-muted">
                {capabilitiesLabel(plugin.capabilities) || t('noFunctions')} · {plugin.enabled ? healthLabel(plugin) : t('off')}
              </p>
              <AddonHelperHint helpers={plugin.helpers} />
              {plugin.enabled && <HelperInstall plugin={plugin} />}
            </div>
            <ActionMenu
              title={pluginName(plugin)}
              actions={[
                plugin.enabled
                  ? { icon: 'deactivate' as const, label: t('deactivate'), onClick: () => void setEnabled(plugin.id, false) }
                  : { icon: 'activate' as const, label: t('activate'), onClick: () => void setEnabled(plugin.id, true) },
                ...(SETTINGS[plugin.id] ? [{ icon: 'setup' as const, label: t('settings'), onClick: () => setSettingsOf(plugin.id) }] : []),
                ...((): MenuAction[] => {
                  // #834: the catalogue has a newer version, or the same one with manifest fields this
                  // copy lacks - update in place, settings and on/off kept; new permissions confirmed first.
                  const entry = catalogEntry(plugin.id)
                  const update = availableUpdate(plugin, entry)
                  if (!entry || !update) return []
                  return [
                    {
                      icon: 'update' as const,
                      // Same version, newer manifest (fields the band's copy lacks): no "v0.0.1 → v0.0.1".
                      label: update.from === update.to ? t('updateSame') : t('update', { from: update.from, to: update.to }),
                      onClick: async () => {
                        if (update.newPermissions.length > 0) {
                          const ok = await confirm(t('updatePermissions', { name: pluginName(plugin), permissions: update.newPermissions.join(', ') }), { confirmLabel: t('updateConfirm') })
                          if (!ok) return
                        }
                        void install(updatedInstallation(plugin, entry))
                      },
                    },
                  ]
                })(),
                {
                  icon: 'remove' as const,
                  label: t('remove'),
                  danger: true,
                  onClick: async () => {
                    if (await confirm(t('removeConfirm', { name: pluginName(plugin) }), { confirmLabel: t('remove'), danger: true })) void uninstall(plugin.id)
                  },
                },
              ]}
            />
          </div>
        ))}
      </div>

      {Settings && <Settings onClose={() => setSettingsOf(null)} />}

      {notInstalled.length > 0 && <h3 className="mb-2 text-sm font-bold uppercase tracking-widest text-ink-muted">{t('available')}</h3>}
      <div className="space-y-2">
        {notInstalled.map((candidate) => (
          <div
            key={candidate.id}
            className="flex items-center gap-3 rounded-container border border-line bg-surface px-4 py-3 shadow-sb"
          >
            <div className="min-w-0 flex-1">
              <p className="font-semibold">{pluginName(candidate)}</p>
              <p className="text-sm text-ink-muted">{capabilitiesLabel(candidate.capabilities)}</p>
              <AddonHelperHint helpers={candidate.helpers} />
            </div>
            <Button onClick={() =>
                void install({ ...candidate, enabled: true, installedAt: Date.now() })
              }>
              {t('install')}
            </Button>
          </div>
        ))}
      </div>

      </section>
    )
  }

  // System → Add-ons: the same Page and cards as every System tab (Marco 2026-12-08) - what the band has, and adding more.
  return (
    <Page title={header.title} info={header.text}>
      <Field type="search" label={t('search')} placeholder={t('searchPlaceholder')} value={query} onChange={(e) => setQuery(e.target.value)} autoComplete="off" spellCheck={false} />
      <Group title={t('installedTitle')}>
      <div className="space-y-2">
        {mine.length === 0 && <p className="text-sm text-ink-faint">{ofKind.length === 0 ? header.empty : t('noMatch')}</p>}
        {mine.map((plugin) => (
          <div key={plugin.id} className={`flex items-start gap-2 rounded-container border border-line bg-surface px-4 py-3 shadow-sb ${plugin.enabled ? '' : 'opacity-60'}`}>
            {/* One row (Marco, 2026-11-14, #870): name, version, what it does and its state - on/off,
                settings and removal behind ⋯ (later also update, version check, repository, #852).
                Switched off stays visible: dimmed and "aus" in the status line. */}
            <div className="min-w-0 flex-1">
              <p className="font-semibold">
                {pluginName(plugin)} <span className="text-sm font-normal text-ink-faint">v{plugin.version}</span>{' '}
                {/* A stand-in that only logs (lib/pluginCatalog.ts TEST_PLUGIN_IDS) - never mistaken for the real thing. */}
                {isTestPlugin(plugin.id) && <Badge tone="warning">{t('testBadge')}</Badge>}
                {(() => {
                  const update = availableUpdate(plugin, catalogEntry(plugin.id))
                  return update && <Badge tone="accent">{update.from === update.to ? t('updateBadgeSame') : t('updateBadge', { to: update.to })}</Badge>
                })()}
              </p>
              <p className="text-sm text-ink-muted">
                {capabilitiesLabel(plugin.capabilities) || t('noFunctions')} · {plugin.enabled ? healthLabel(plugin) : t('off')}
              </p>
              <AddonHelperHint helpers={plugin.helpers} />
              {plugin.enabled && <HelperInstall plugin={plugin} />}
            </div>
            <ActionMenu
              title={pluginName(plugin)}
              actions={[
                plugin.enabled
                  ? { icon: 'deactivate' as const, label: t('deactivate'), onClick: () => void setEnabled(plugin.id, false) }
                  : { icon: 'activate' as const, label: t('activate'), onClick: () => void setEnabled(plugin.id, true) },
                ...(SETTINGS[plugin.id] ? [{ icon: 'setup' as const, label: t('settings'), onClick: () => setSettingsOf(plugin.id) }] : []),
                ...((): MenuAction[] => {
                  // #834: the catalogue has a newer version, or the same one with manifest fields this
                  // copy lacks - update in place, settings and on/off kept; new permissions confirmed first.
                  const entry = catalogEntry(plugin.id)
                  const update = availableUpdate(plugin, entry)
                  if (!entry || !update) return []
                  return [
                    {
                      icon: 'update' as const,
                      // Same version, newer manifest (fields the band's copy lacks): no "v0.0.1 → v0.0.1".
                      label: update.from === update.to ? t('updateSame') : t('update', { from: update.from, to: update.to }),
                      onClick: async () => {
                        if (update.newPermissions.length > 0) {
                          const ok = await confirm(t('updatePermissions', { name: pluginName(plugin), permissions: update.newPermissions.join(', ') }), { confirmLabel: t('updateConfirm') })
                          if (!ok) return
                        }
                        void install(updatedInstallation(plugin, entry))
                      },
                    },
                  ]
                })(),
                {
                  icon: 'remove' as const,
                  label: t('remove'),
                  danger: true,
                  onClick: async () => {
                    if (await confirm(t('removeConfirm', { name: pluginName(plugin) }), { confirmLabel: t('remove'), danger: true })) void uninstall(plugin.id)
                  },
                },
              ]}
            />
          </div>
        ))}
      </div>

      </Group>
      {Settings && <Settings onClose={() => setSettingsOf(null)} />}

      {(notInstalled.length > 0 || (isAdmin && workspaceId)) && (
        <Group title={t('addTitle')}>
      {notInstalled.length > 0 && <h3 className="mb-2 text-sm font-bold uppercase tracking-widest text-ink-muted">{t('available')}</h3>}
      <div className="space-y-2">
        {notInstalled.map((candidate) => (
          <div
            key={candidate.id}
            className="flex items-center gap-3 rounded-container border border-line bg-surface px-4 py-3 shadow-sb"
          >
            <div className="min-w-0 flex-1">
              <p className="font-semibold">{pluginName(candidate)}</p>
              <p className="text-sm text-ink-muted">{capabilitiesLabel(candidate.capabilities)}</p>
              <AddonHelperHint helpers={candidate.helpers} />
            </div>
            <Button onClick={() =>
                void install({ ...candidate, enabled: true, installedAt: Date.now() })
              }>
              {t('install')}
            </Button>
          </div>
        ))}
      </div>

      {page && isAdmin && workspaceId && <AddonCatalog workspaceId={workspaceId} installed={installed} query={query} onPick={(repository) => setPicked({ repository, at: Date.now() })} />}
      {page && isAdmin && workspaceId && <RepositoryAddonInstall workspaceId={workspaceId} installed={installed} install={install} requested={picked} />}
        </Group>
      )}
    </Page>
  )
}
