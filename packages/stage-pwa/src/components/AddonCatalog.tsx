import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { DEFAULT_ADDON_LIST, type AddonCatalog as Catalog, type AddonListSource, type PluginInstallation } from 'shared-types'
import { addAddonList, bandAddonLists, catalogMatches, fetchAddonCatalog, readListsOf, removeAddonList, RepositoryAddonError, type CatalogFilter } from '../lib/addonRepository'
import { capabilitiesLabel } from '../lib/pluginCatalog'
import { useDialogStore } from '../store/useDialogStore'
import { Badge, Button, Field, IconButton, Segmented } from './ui'

/**
 * The add-on catalogue (docs/32 §12a, #1035) - only the admin sees it. The band's suggestion lists (StageBoard's always, the band's own added
 * by address) → the host reads them and every add-on repository they name → a list to search and filter; "Ansehen" opens the same details and
 * install as typing the address.
 */
export function AddonCatalog({
  workspaceId,
  installed,
  query,
  onPick,
}: {
  workspaceId: string
  installed: readonly PluginInstallation[]
  query: string
  onPick: (repository: string) => void
}) {
  const { t } = useTranslation('addons')
  const confirm = useDialogStore((state) => state.confirm)
  const [own, setOwn] = useState<AddonListSource[]>([])
  const [catalog, setCatalog] = useState<Catalog | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [filter, setFilter] = useState<CatalogFilter>('all')
  const [address, setAddress] = useState('')
  const [addError, setAddError] = useState<string | null>(null)

  const errorText = useCallback((code: string) => t(`repo.err.${code}`, { defaultValue: t('repo.err.other', { code }) }), [t])

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const lists = await bandAddonLists(workspaceId)
      setOwn(lists)
      setCatalog(await fetchAddonCatalog(workspaceId, readListsOf(lists)))
    } catch (err) {
      setError(errorText(err instanceof RepositoryAddonError ? err.code : 'other'))
    } finally {
      setLoading(false)
    }
  }, [workspaceId, errorText])

  useEffect(() => {
    void load()
  }, [load])

  async function add() {
    setAddError(null)
    try {
      await addAddonList(workspaceId, address)
      setAddress('')
      await load()
    } catch (err) {
      setAddError(errorText(err instanceof RepositoryAddonError ? err.code : 'other'))
    }
  }

  const ownOf = (repository: string) => own.find((list) => list.repository === repository)
  const shown = (catalog?.addons ?? []).filter((entry) => catalogMatches(entry, query, filter, capabilitiesLabel))
  const time = (at: number) => new Date(at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })

  return (
    <div className="mt-6">
      <div className="mb-2 flex items-center gap-2">
        <h3 className="flex-1 text-sm font-bold uppercase tracking-widest text-ink-muted">{t('catalog.title')}</h3>
        <Button variant="quiet" onClick={() => void load()} disabled={loading}>
          {loading ? '…' : t('catalog.reload')}
        </Button>
      </div>
      <Segmented
        label={t('catalog.filter')}
        value={filter}
        onChange={setFilter}
        options={[
          { value: 'all', label: t('catalog.all') },
          { value: 'noHelper', label: t('catalog.noHelper') },
          { value: 'helper', label: t('catalog.helper') },
        ]}
      />
      {error && <p className="mt-2 text-sm text-danger">{error}</p>}
      <div className="mt-3 space-y-2">
        {catalog && shown.length === 0 && <p className="text-sm text-ink-faint">{catalog.addons.length === 0 ? t('catalog.empty') : t('catalog.noMatch')}</p>}
        {shown.map((entry) => {
          const m = entry.manifest
          const mine = m ? installed.find((plugin) => plugin.id === m.id) : undefined
          return (
            <div key={entry.repository} className="flex items-center gap-3 rounded-container border border-line bg-surface px-4 py-3 shadow-sb">
              <div className="min-w-0 flex-1">
                <p className="font-semibold">
                  {m ? m.name : entry.repository} {m && <span className="text-sm font-normal text-ink-faint">v{m.version}</span>}{' '}
                  {mine && <Badge tone="accent">{t('catalog.installed')}</Badge>}
                </p>
                <p className="break-all text-sm text-ink-muted">
                  {m
                    ? [capabilitiesLabel(m.capabilities), t(`repo.runs.${m.runtime}`), m.helpers?.android || m.helpers?.desktop ? t('catalog.needsHelper') : null, entry.publisher].filter(Boolean).join(' · ')
                    : errorText(entry.error ?? 'other')}
                </p>
              </div>
              {m && <Button onClick={() => onPick(entry.repository)}>{t('catalog.open')}</Button>}
            </div>
          )
        })}
      </div>

      <h3 className="mb-2 mt-6 text-sm font-bold uppercase tracking-widest text-ink-muted">{t('catalog.lists')}</h3>
      <ul className="space-y-2">
        {(catalog?.lists ?? readListsOf(own).map((repository) => ({ repository }) as Catalog['lists'][number])).map((list) => {
          const mine = ownOf(list.repository)
          return (
            <li key={list.repository} className="flex items-center gap-3 rounded-container border border-line bg-surface px-4 py-2">
              <div className="min-w-0 flex-1">
                <p className="font-semibold">{list.name ?? list.repository}</p>
                <p className="break-all text-sm text-ink-muted">
                  {list.repository === DEFAULT_ADDON_LIST ? `${t('catalog.stageboardList')} · ` : ''}
                  {list.error ? errorText(list.error) : list.readAt !== undefined ? t('catalog.readAt', { time: time(list.readAt) }) : list.repository}
                </p>
              </div>
              {mine && (
                <IconButton
                  icon="remove"
                  label={t('catalog.removeList')}
                  onClick={async () => {
                    if (!(await confirm(t('catalog.removeListConfirm', { name: list.name ?? list.repository }), { danger: true, confirmLabel: t('catalog.removeList') }))) return
                    await removeAddonList(workspaceId, mine.id)
                    await load()
                  }}
                />
              )}
            </li>
          )
        })}
      </ul>
      <form
        className="mt-2 flex items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          if (address.trim()) void add()
        }}
      >
        <div className="min-w-0 flex-1">
          <Field label={t('catalog.listAddress')} placeholder="github.com/…/…" value={address} onChange={(e) => setAddress(e.target.value)} autoComplete="off" spellCheck={false} error={addError ?? undefined} />
        </div>
        <Button type="submit" disabled={!address.trim()}>
          {t('catalog.addList')}
        </Button>
      </form>
    </div>
  )
}
