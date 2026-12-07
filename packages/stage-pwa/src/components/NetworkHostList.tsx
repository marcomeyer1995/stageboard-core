import { useEffect, useState } from 'react'
import { discoverHosts, pairingConfirmation, pairWithHost, hostFingerprint, type FoundHost } from '../lib/native'
import { useDialogStore } from '../store/useDialogStore'
import { Button } from './ui'
import { useTranslation } from 'react-i18next'

/**
 * Native app (#351): the Hosts announcing themselves on the local network - tap one to
 * connect. Finding a host isn't trusting it: connecting reads the certificate the host really
 * presents and asks to confirm its fingerprint, exactly as for a typed-in address.
 *
 * `pickSingle` (join screen): a search that finds exactly one host connects to it at once - the
 * fingerprint question still comes, so one tap on "Verbinden" is enough (Marco, 2026-12-07).
 * `onSearched` gets the number found after every search.
 */
export function NetworkHostList({ autoSearch = false, pickSingle = false, onPaired, onSearched }: { autoSearch?: boolean; pickSingle?: boolean; onPaired?: () => void; onSearched?: (count: number) => void }) {
  const { t } = useTranslation('band')
  const confirm = useDialogStore((state) => state.confirm)
  const [servers, setHosts] = useState<FoundHost[] | null>(null)
  const [searching, setSearching] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function search() {
    setSearching(true)
    setError(null)
    let found: FoundHost[] = []
    try {
      found = await discoverHosts()
    } catch {
      found = []
    }
    setHosts(found)
    setSearching(false)
    onSearched?.(found.length)
    if (pickSingle && found.length === 1) void connect(found[0]!)
  }

  useEffect(() => {
    if (autoSearch) void search()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function connect(server: FoundHost) {
    setError(null)
    let fingerprint: string
    try {
      fingerprint = await hostFingerprint(server.host)
    } catch {
      setError(t('servers.notAnswering', { name: server.name }))
      return
    }
    const question = pairingConfirmation(server.name, server.host, fingerprint)
    if (!(await confirm(question.message, { title: question.title, confirmLabel: t('servers.connect') }))) return
    await pairWithHost(server.host, fingerprint)
    onPaired?.()
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm text-ink-muted">{t('servers.inNetwork')}</span>
        <Button disabled={searching} onClick={() => void search()}>
          {searching ? t('servers.searching') : servers ? t('servers.searchAgain') : t('servers.search')}
        </Button>
      </div>
      {servers?.length === 0 && !searching && <p className="text-sm text-ink-faint">{t('servers.none')}</p>}
      {servers?.map((server) => (
        <button
          key={`${server.name}@${server.host}`}
          type="button"
          onClick={() => void connect(server)}
          className="flex min-h-form items-center justify-between gap-2 rounded-control bg-control px-3 text-left text-base text-ink [@media(hover:hover)]:hover:bg-control-hover"
        >
          <span className="font-semibold">{server.name}</span>
          <span className="text-sm text-ink-muted">{server.host}</span>
        </button>
      ))}
      {error && <p className="text-sm text-warn">{error}</p>}
    </div>
  )
}
