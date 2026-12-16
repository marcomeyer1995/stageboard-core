import { useSettledVisualViewport, visibleArea } from '../lib/useVisualViewport'
import { useEffect, useRef, useState } from 'react'
import type { WorkspaceRoster, WorkspaceSummary } from 'shared-types'
import { parseJoinPayload, type JoinPayload } from '../lib/qrCode'
import { Network, parseWifiQr } from '../lib/network'
import { stayOnWifi } from '../lib/networkStay'
import { pairsWithHost, pairingConfirmation, pairWithHost, hostFingerprint } from '../lib/native'
import { useHostUrlStore } from '../store/useHostUrlStore'
import { NetworkHostList } from './NetworkHostList'
import { QrScanner } from './QrScanner'
import { RestoreBackupTab } from './RestoreBackupTab'
import { useActiveProfileStore } from '../store/useActiveProfileStore'
import { useDialogStore } from '../store/useDialogStore'
import { useWorkspaceStore } from '../store/useWorkspaceStore'
import { BackToWorkingBandLink } from './BackToWorkingBandLink'
import { startOwnHost } from '../host/ownHost'
import { useBackHandler } from '../lib/backNavigation'
import { Switch, Button, PinInput, LogoLockup, Tabs } from './ui'
import { INPUT, INPUT_FREE } from './ui/styles'
import { useTranslation } from 'react-i18next'

/**
 * Shown by App.tsx instead of the Dashboard whenever the active workspace has no stored
 * database credentials yet (see #21) - replaces the old bare `window.prompt()`
 * (`useEnsureWorkspaceCredentials.ts`, removed) with a real join screen.
 *
 * 2026-09-01 WiFi-style redesign, at Marco's explicit request after losing every device's
 * cached admin credential at once with no way back in: modeled directly on joining WiFi. Three
 * steps, matching `useWorkspaceStore.ts`'s three actions:
 * 1. `listWorkspaces()` - every band the currently-configured Host hosts, shown with no
 *    code needed at all (the SSID-list equivalent). Scanning a QR skips straight past this and
 *    the next step (the QR carries `workspaceId:code` together, `InviteBandView.tsx`'s pairing).
 * 2. Pick one, type its standing code (`fetchRoster`) - the "network password" step. The code
 *    never expires on its own; there's no TTL/countdown to fight through anymore.
 * 3. Pick who you are from that band's roster (`joinAsMember`). A non-admin entry
 *    (`RosterMember.isAdmin`) has no password concept at all anymore (2026-09-02 second
 *    follow-up, at Marco's explicit request, after locking himself out testing the *first*
 *    follow-up's design twice in one day) - tapping it just works, immediately, every time. An
 *    admin entry needs a 4-digit code: either that person's own self-assigned PIN, or the
 *    *universal* recovery code that always works for any admin here - the last 4 digits of the
 *    band's own access code (the one already typed in step 2). That's the actual
 *    account-recovery mechanism now: no separate secret to lose, and it works with nobody else's
 *    device or session required at all. On success, `handleJoinAs` also calls
 *    `useActiveProfileStore`'s `setActive` with that exact profileId (2026-09-02 eighth
 *    follow-up, at Marco's explicit request) - the pick here already answered "wer bist du?",
 *    so without this App.tsx's `needsProfile` gate would immediately re-ask the identical
 *    question via ProfileRolePickerView right afterward.
 *
 * The first step has three tabs (Marco, 2026-12-07): "QR-Code" (the default), "Manuell" (host, then band) and "Neue Band" - a
 * brand-new device knows about zero workspaces (`useWorkspaceStore.ts` seeds none), so this is the very first screen for someone
 * who just downloaded the app. In the app a band is always founded on this device (Marco, 2026-12-07): it becomes the band's host
 * (`startOwnHost`) unless switched off, and another device takes the host role over later if needed - the device that is to
 * become host confirms that. The browser cannot host, so there the band is founded on the host that serves the page.
 *
 * "Passwort direkt eingeben" is the pre-#21 raw-credential mechanism, kept for script-
 * provisioned dev workspaces, which have no admin device to show a code from at all.
 *
 * The camera that scans the QR code is `QrScanner.tsx` (stops and restarts with the app, frame, focus, zoom).
 *
 * `onClose` (#68): also reused as a voluntary "join an additional band" flow from
 * `BandManagementView.tsx`, for a device that already has at least one working band - unlike
 * the forced App.tsx onboarding gate (no `onClose` there, nothing to close back to), this case
 * needs an explicit way out if the person changes their mind. Deliberately its own "Abbrechen"
 * button, not `BackToWorkingBandLink` (suppressed here, only shown for the forced gate) - found
 * live: that component lists every workspace *except* the active one, which for this voluntary
 * case is exactly backwards (the active workspace is the perfectly-working one someone opening
 * this dialog wants back, and clicking one of the *other* listed bands switches away from it
 * instead). "Abbrechen" never touches `activeWorkspaceId` at all, so simply closing already
 * leaves the untouched active workspace exactly where it was. Only rendered on step 1 (steps
 * 2/3 already have their own "back" links to get there first) and auto-fired after a
 * successful join, so the caller's overlay dismisses itself the moment there's something worth
 * showing instead.
 * `fixed inset-0` on the root (all three steps) rather than plain `h-dvh`: harmless when used
 * as App.tsx's onboarding gate (nothing else renders alongside it there), but required for this
 * new usage, where it has to sit on top of the already-rendered BandManagementView.tsx.
 */
export function JoinBandView({ onClose }: { onClose?: () => void } = {}) {
  const { t } = useTranslation('band')
  useBackHandler(onClose ?? null)
  // Pinned to the visible area, so the on-screen keyboard never hides the fields or the bottom row.
  const visible = useSettledVisualViewport()
  const addWorkspace = useWorkspaceStore((state) => state.addWorkspace)
  const listWorkspaces = useWorkspaceStore((state) => state.listWorkspaces)
  const fetchRoster = useWorkspaceStore((state) => state.fetchRoster)
  const joinAsMember = useWorkspaceStore((state) => state.joinAsMember)
  const joinWithPassword = useWorkspaceStore((state) => state.joinWithPassword)
  const setActiveProfile = useActiveProfileStore((state) => state.setActive)
  const confirm = useDialogStore((state) => state.confirm)
  // The native app (#348) pairs with a Host first - its own origin isn't one.
  const native = pairsWithHost()
  const serverUrl = useHostUrlStore((state) => state.url)
  const [serverAddress, setHostAddress] = useState('')
  const [connectError, setConnectError] = useState<string | null>(null)
  // Joining the band hotspot from here (#1087): the phone may still be on the home Wi-Fi, where no host is found. Android 10+ only.
  const promptFields = useDialogStore((state) => state.promptFields)
  const [canJoinWifi, setCanJoinWifi] = useState(false)
  const [hotspotJoined, setHotspotJoined] = useState<string | null>(null)
  const [hostSearch, setHostSearch] = useState(0)
  const joiningWifi = useRef<string | null>(null)
  useEffect(() => {
    if (!native) return
    Network.status()
      .then((status) => setCanJoinWifi(status.canJoin))
      .catch(() => setCanJoinWifi(false))
  }, [native])
  const joinHotspot = async (ssid: string, password: string) => {
    if (joiningWifi.current === ssid) return
    joiningWifi.current = ssid
    setConnectError(null)
    try {
      await stayOnWifi(ssid, password)
      setHotspotJoined(ssid)
      setHostSearch((n) => n + 1)
    } catch (error) {
      joiningWifi.current = null
      setConnectError(t('join.hotspotFailed', { ssid, reason: error instanceof Error ? error.message : String(error) }))
    }
  }
  const askHotspot = async () => {
    const answer = await promptFields(
      t('join.hotspotTitle'),
      [
        { key: 'ssid', label: t('join.hotspotName') },
        { key: 'password', label: t('join.hotspotPassword'), type: 'password' },
      ],
      t('join.hotspotSubmit'),
    )
    if (!answer?.ssid?.trim()) return
    joiningWifi.current = null
    await joinHotspot(answer.ssid.trim(), answer.password ?? '')
  }
  // Step 1's three ways in: scan the invite (the default - it does everything at once), pick host and band by hand, or found a band.
  const [tab, setTab] = useState<'qr' | 'manual' | 'new' | 'backup'>('qr')
  const [newBandName, setNewBandName] = useState('')
  const [othersJoin, setOthersJoin] = useState(true)
  const [founding, setFounding] = useState(false)
  const [foundError, setFoundError] = useState<string | null>(null)
  // Picking by hand: how many hosts the last search found (null before one), and switching away from a paired host.
  const [hostsFound, setHostsFound] = useState<number | null>(null)
  const [changingHost, setChangingHost] = useState(false)

  const [busy, setBusy] = useState(false)
  const [fallbackWorkspaceId, setFallbackWorkspaceId] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [isAdmin, setIsAdmin] = useState(false)

  // Step 1: the SSID-list equivalent - every band the Host hosts, no code needed yet.
  const [workspaces, setWorkspaces] = useState<WorkspaceSummary[] | null>(null)
  const [loadingWorkspaces, setLoadingWorkspaces] = useState(false)

  // Step 2: one band picked from the list, waiting for its code.
  const [selectedWorkspace, setSelectedWorkspace] = useState<WorkspaceSummary | null>(null)
  const [manualCode, setManualCode] = useState('')

  // Step 3: the roster picker, once a code resolved successfully.
  const [code, setCode] = useState<string | null>(null)
  const [roster, setRoster] = useState<WorkspaceRoster | null>(null)
  // Which roster row is expanded with a code prompt - only ever an `isAdmin: true` entry;
  // picking anyone else joins immediately with no extra step (2026-09-02 second follow-up: a
  // non-admin has no password concept at all anymore).
  const [passwordProfileId, setPasswordProfileId] = useState<string | null>(null)
  const [memberPasswordInput, setMemberPasswordInput] = useState('')

  const busyRef = useRef(false)


  const workspacesExist = !!workspaces && workspaces.length > 0

  async function loadWorkspaces() {
    setLoadingWorkspaces(true)
    const result = await listWorkspaces()
    setLoadingWorkspaces(false)
    setWorkspaces(result ?? [])
  }

  useEffect(() => {
    // The native app without a paired host has nothing to ask yet - pairing loads the list.
    if (native && !serverUrl) return
    void loadWorkspaces()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /** Native app: trust the host by the certificate it presents (after the user confirms its
   * fingerprint) and use it - for a typed-in address, without a QR code. */
  async function connectByAddress() {
    const host = serverAddress.trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '')
    if (!host) return
    setConnectError(null)
    let fingerprint: string
    try {
      fingerprint = await hostFingerprint(host)
    } catch {
      setConnectError(t('join.noServerAt', { host }))
      return
    }
    const question = pairingConfirmation(host, host, fingerprint)
    const trusted = await confirm(question.message, { title: question.title, confirmLabel: t('connect') })
    if (!trusted) return
    await pairWithHost(host, fingerprint)
    setChangingHost(false)
    await loadWorkspaces()
  }

  /** A scanned invite: in the native app it also pairs with the server it names. */
  async function joinFromPayload(payload: JoinPayload) {
    if (native) {
      if (!payload.host || !payload.fingerprint) {
        setConnectError(t('join.noServerId'))
        return
      }
      await pairWithHost(payload.host, payload.fingerprint)
    }
    await handleFetchRoster(payload.workspaceId, payload.code)
  }

  /** Founds the band. In the app always on this device, which starts as the host first unless the person keeps the band to
   * this device alone; a host paired here before is let go. In the browser on the host that serves the page. */
  async function foundBand() {
    const name = newBandName.trim()
    if (!name || founding) return
    setFounding(true)
    setFoundError(null)
    if (native) useHostUrlStore.getState().setUrl(null)
    if (native && othersJoin) {
      const error = await startOwnHost()
      if (error) {
        setFoundError(t('join.hostFailed', { error }))
        setFounding(false)
        return
      }
    }
    await addWorkspace(name)
    setFounding(false)
  }

  async function handleFetchRoster(workspaceId: string, enteredCode: string) {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    const result = await fetchRoster(workspaceId, enteredCode)
    setBusy(false)
    busyRef.current = false
    if (result) {
      setCode(enteredCode)
      setRoster(result)
    }
  }

  // Picks up a `?ws=&code=` link (InviteBandView.tsx's `buildJoinUrl` - see #21 seventh
  // follow-up) opened by a *native* camera app rather than scanned in-app: same effect as a
  // successful in-app scan, skipping straight to step 3, so the URL doubles as both "open the
  // right Host" and "join this band" in one action, not just the former. Clears the
  // query string afterwards so a later reload/share of this URL doesn't repeat the same
  // roster fetch, or leak the code into browser history more than once.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const workspaceId = params.get('ws')
    const linkCode = params.get('code')
    if (workspaceId && linkCode) {
      window.history.replaceState(null, '', window.location.pathname)
      void handleFetchRoster(workspaceId, linkCode)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function handleJoinAs(profileId: string, memberPassword?: string) {
    if (busyRef.current || !code || !roster) return
    busyRef.current = true
    setBusy(true)
    const workspace = await joinAsMember(roster.workspaceId, roster.workspaceName, code, profileId, memberPassword)
    setBusy(false)
    busyRef.current = false
    if (!workspace) return
    // Picking a roster member here already answered "wer bist du?" - without this, App.tsx's
    // needsProfile gate (activeProfileId still undefined) immediately re-asks the exact same
    // question via ProfileRolePickerView, whose list can even show empty right after a
    // password-less non-admin join (PouchDB sync hasn't pulled the `profiles:*` docs down yet -
    // an admin join looks fine only because typing the password bought sync more time). Same
    // fix as BandManagementView.tsx's performActivate for switching profiles later.
    setActiveProfile(roster.workspaceId, profileId)
    onClose?.()
  }

  function handlePickMember(member: WorkspaceRoster['members'][number]) {
    if (member.isAdmin) {
      setPasswordProfileId(member.profileId)
      setMemberPasswordInput('')
    } else {
      void handleJoinAs(member.profileId)
    }
  }

  function backToList() {
    setRoster(null)
    setCode(null)
    setPasswordProfileId(null)
    setSelectedWorkspace(null)
    setManualCode('')
  }

  // Step 3: pick who you are.
  if (roster) {
    return (
      <div className="fixed inset-0 z-bars flex flex-col items-center [justify-content:safe_center] gap-6 overflow-y-auto sb-app-bg sb-pad-safe text-ink" style={visibleArea(visible)}>
        <div className="w-full max-w-sm space-y-4 py-4">
          <div>
            <h1 className="text-2xl font-bold">{t('join.whoAreYou')}</h1>
            <p className="mt-1 text-sm text-ink-muted">{t('join.band', { band: roster.workspaceName })}</p>
          </div>

          <ul className="space-y-2">
            {roster.members.map((member) => (
              <li key={member.profileId} className="rounded-container border border-line bg-surface">
                {passwordProfileId === member.profileId ? (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault()
                      if (memberPasswordInput.length === 4) void handleJoinAs(member.profileId, memberPasswordInput)
                    }}
                    className="flex flex-col gap-2 p-3"
                  >
                    <span className="font-semibold">{member.name}</span>
                    <div className="flex gap-2">
                      <PinInput value={memberPasswordInput} onChange={setMemberPasswordInput} placeholder={t('code')} autoFocus className="flex-1" />
                      <Button variant="primary" className="flex-shrink-0" type="submit" disabled={busy || memberPasswordInput.length !== 4}>
                        {busy ? '…' : t('join.join')}
                      </Button>
                    </div>
                    {/* Admin-only screen (2026-09-02 second follow-up, at Marco's explicit
                        request) - only reached for an `isAdmin: true` entry. Deliberately no
                        hint here about the universal recovery code (the band code's own last 4
                        digits, also accepted alongside the person's own self-assigned PIN) -
                        2026-09-02 third follow-up, at Marco's explicit request: that mechanism
                        stays undocumented in the UI on purpose, known only to him. */}
                    <button
                      type="button"
                      onClick={() => setPasswordProfileId(null)}
                      className="min-h-form inline-flex items-center self-start text-base text-ink-faint underline"
                    >
                      {t('cancel')}
                    </button>
                  </form>
                ) : (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handlePickMember(member)}
                    className="flex w-full items-center justify-between px-4 py-3 text-left [@media(hover:hover)]:hover:bg-control-hover disabled:opacity-40"
                  >
                    <span>{member.name}</span>
                  </button>
                )}
              </li>
            ))}
          </ul>

          <button type="button" onClick={backToList} className="min-h-form w-full text-center text-sm text-ink-faint underline">
            {t('join.otherBandOrCode')}
          </button>
        </div>
      </div>
    )
  }

  // Step 2: code entry, scoped to the band picked in step 1.
  if (selectedWorkspace) {
    return (
      <div className="fixed inset-0 z-bars flex flex-col items-center [justify-content:safe_center] gap-6 overflow-y-auto sb-app-bg sb-pad-safe text-ink" style={visibleArea(visible)}>
        <div className="w-full max-w-sm space-y-4 py-4">
          <div>
            <h1 className="text-2xl font-bold">{selectedWorkspace.workspaceName}</h1>
            <p className="mt-1 text-sm text-ink-muted">{t('join.enterCode')}</p>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault()
              if (manualCode.trim()) void handleFetchRoster(selectedWorkspace.workspaceId, manualCode.trim())
            }}
            className="flex gap-2"
          >
            <input
              value={manualCode}
              onChange={(e) => setManualCode(e.target.value.replace(/\D/g, '').slice(0, 8))}
              placeholder={t('join.code8')}
              inputMode="numeric"
              autoFocus
              className={`h-form min-w-0 flex-1 min-w-0 px-3 text-center text-lg tracking-widest ${INPUT_FREE}`}
            />
            <Button variant="primary" className="flex-shrink-0" type="submit" disabled={busy || manualCode.trim().length === 0}>
              {busy ? '…' : t('join.next')}
            </Button>
          </form>

          <button type="button" onClick={backToList} className="min-h-form w-full text-center text-sm text-ink-faint underline">
            {t('join.otherBand')}
          </button>
        </div>
      </div>
    )
  }

  // Step 1: three ways in, as tabs (Marco, 2026-12-07) - scan the invite (it names the host, the band and its code at once), pick
  // the host and then the band by hand, or found a new band.
  const hostAddressForm = (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        void connectByAddress()
      }}
      className="flex gap-2"
    >
      <input
        value={serverAddress}
        onChange={(e) => setHostAddress(e.target.value)}
        placeholder="192.168.178.158"
        inputMode="url"
        className={`h-form flex-1 min-w-0 px-3 text-base ${INPUT_FREE}`}
        aria-label={t('join.serverAddress')}
      />
      <Button className="flex-shrink-0" type="submit" disabled={!serverAddress.trim()}>
        {t('connect')}
      </Button>
    </form>
  )
  // Nothing to join by hand: no host in the network, or a host without a band - founding one is the way on.
  const nothingToJoin = (native && !serverUrl && hostsFound === 0) || workspaces?.length === 0

  return (
    <div className="fixed inset-0 z-bars flex flex-col items-center [justify-content:safe_center] gap-6 overflow-y-auto sb-app-bg sb-pad-safe text-ink" style={visibleArea(visible)}>
      <div className="w-full max-w-sm space-y-4 py-4">
        {!onClose && <BackToWorkingBandLink />}

        <LogoLockup />

        <div>
          <h1 className="text-2xl font-bold">{t('join.title')}</h1>
          <p className="mt-1 text-sm text-ink-muted">{t('join.intro')}</p>
        </div>

        {/* Only when opened voluntarily from BandManagementView.tsx (#68) - the forced
            App.tsx onboarding gate passes no onClose, since there's nothing to close back to
            with zero known bands. */}
        {onClose && (
          <Button fullWidth onClick={onClose}>
            {t('cancel')}
          </Button>
        )}

        {!native && /Android/i.test(navigator.userAgent) && (
          <a href="/app" className="flex min-h-form items-center justify-center rounded-control bg-control-strong px-4 text-base font-semibold text-ink">
            {t('join.installApp')}
          </a>
        )}

        <Tabs
          label={t('join.title')}
          value={tab}
          onChange={setTab}
          tabs={[
            { value: 'qr', label: t('join.tabQr') },
            { value: 'manual', label: t('join.tabManual') },
            { value: 'new', label: t('join.tabNew') },
            // A band set up again from its backup (#1126) lives on this device until a host is switched on - the app only.
            ...(native ? [{ value: 'backup' as const, label: t('join.tabBackup') }] : []),
          ]}
        />

        {tab === 'qr' && (
          <div className="space-y-2">
            <QrScanner
              onScan={(text) => {
                // The QR carries the band and its code together (InviteBandView.tsx's `buildJoinUrl`): a scan skips past the list and the
                // code. Anything that does not parse (an unrelated QR code) is ignored and scanning goes on.
                // The band hotspot's own Wi-Fi QR code (#1087) joins it and stays there; scanning goes on for the band's code.
                const hotspot = canJoinWifi ? parseWifiQr(text) : null
                if (hotspot) {
                  void joinHotspot(hotspot.ssid, hotspot.password)
                  return false
                }
                const payload = parseJoinPayload(text)
                if (!payload) return false
                void joinFromPayload(payload)
                return true
              }}
            />
            <p className="text-sm text-ink-muted">{t('join.qrHint')}</p>
            {canJoinWifi && <p className="text-sm text-ink-muted">{hotspotJoined ? t('join.hotspotJoinedQr', { ssid: hotspotJoined }) : t('join.qrHotspotHint')}</p>}
            {connectError && <p className="text-sm text-warn">{connectError}</p>}
          </div>
        )}

        {tab === 'manual' && (
          <div className="space-y-4">
            {/* The native app pairs with a host first - in the browser the page's own origin is the host. */}
            {native && (
              <section className="space-y-2">
                <StepHeading number={1} label={t('join.stepHost')} />
                {serverUrl && !changingHost ? (
                  <div className="flex min-h-form items-center justify-between gap-2 rounded-container border border-line bg-surface px-3">
                    <span className="min-w-0 truncate text-base">
                      {t('join.pairedWith')}
                      <span className="font-semibold">{serverUrl.replace(/^https:\/\//, '')}</span>
                    </span>
                    <button type="button" onClick={() => setChangingHost(true)} className="inline-flex min-h-form flex-shrink-0 items-center text-sm text-ink-faint underline">
                      {t('join.changeHost')}
                    </button>
                  </div>
                ) : (
                  <div className="space-y-2 rounded-container border border-line bg-surface p-3">
                    {/* #351: hosts announcing themselves, searched right away; exactly one found is taken at once (its fingerprint
                        is still confirmed). Switching from a paired host lists them only - the one found may be the current one. */}
                    <NetworkHostList
                      key={hostSearch}
                      autoSearch
                      pickSingle={!serverUrl}
                      onSearched={setHostsFound}
                      onPaired={() => {
                        setChangingHost(false)
                        void loadWorkspaces()
                      }}
                    />
                    {canJoinWifi && (
                      <div className="space-y-1">
                        {hotspotJoined && <p className="text-sm text-ink-muted">{t('join.hotspotJoined', { ssid: hotspotJoined })}</p>}
                        <Button variant="secondary" onClick={() => void askHotspot()}>
                          {t('join.hotspotButton')}
                        </Button>
                      </div>
                    )}
                    {hostAddressForm}
                    {connectError && <p className="text-sm text-warn">{connectError}</p>}
                  </div>
                )}
              </section>
            )}

            {(!native || serverUrl) && (
              <section className="space-y-2">
                <div className="flex items-center justify-between">
                  <StepHeading number={native ? 2 : undefined} label={t('join.stepBand')} />
                  <button type="button" onClick={() => void loadWorkspaces()} className="inline-flex min-h-form items-center text-sm text-ink-faint underline">
                    {t('join.reload')}
                  </button>
                </div>
                {loadingWorkspaces && <p className="text-sm text-ink-muted">{t('join.loading')}</p>}
                {!loadingWorkspaces && workspaces?.length === 0 && <p className="text-sm text-ink-muted">{t('join.noBands')}</p>}
                {!loadingWorkspaces && workspaces && workspaces.length > 0 && (
                  <ul className="space-y-2">
                    {workspaces.map((workspace) => (
                      <li key={workspace.workspaceId}>
                        <button
                          type="button"
                          onClick={() => setSelectedWorkspace(workspace)}
                          className="w-full min-h-stage rounded-control bg-control px-4 text-left font-semibold [@media(hover:hover)]:hover:bg-control-hover"
                        >
                          {workspace.workspaceName}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}

            {nothingToJoin && (
              <Button fullWidth onClick={() => setTab('new')}>
                {t('foundNew')}
              </Button>
            )}

            {/* "Passwort direkt eingeben": the pre-#21 raw-credential way in, for script-provisioned bands - rarely needed, so folded. */}
            <details>
              <summary className="cursor-pointer select-none py-3 text-sm text-ink-muted">{t('join.manual')}</summary>
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  if (fallbackWorkspaceId.trim() && username.trim() && password.trim()) {
                    joinWithPassword(fallbackWorkspaceId.trim(), username.trim(), password.trim(), isAdmin)
                  }
                }}
                className="flex flex-col gap-2"
              >
                <p className="text-sm text-ink-muted">{t('join.manualHint')}</p>
                <input
                  value={fallbackWorkspaceId}
                  onChange={(e) => setFallbackWorkspaceId(e.target.value)}
                  placeholder={t('join.bandId')}
                  aria-label={t('join.bandId')}
                  className={`h-form px-3 ${INPUT}`}
                />
                {/* Per-person-accounts follow-up: every account has its own username now, no
                    fixed formula to derive it from - has to be typed in alongside the password. */}
                <input
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder={t('join.username')}
                  aria-label={t('join.username')}
                  className={`h-form px-3 ${INPUT}`}
                />
                <div className="flex gap-2">
                  <input
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={t('join.password')}
                    aria-label={t('join.password')}
                    className={`h-form flex-1 min-w-0 px-3 ${INPUT_FREE}`}
                  />
                  <Button className="flex-shrink-0" type="submit">
                    OK
                  </Button>
                </div>
                {/* Self-declared, not verified here - a wrong guess only mis-shows admin UI,
                    the database's roster validator is what actually enforces admin-only writes. */}
                <Switch label={t('join.isAdmin')} checked={isAdmin} onChange={setIsAdmin} />
              </form>
            </details>
          </div>
        )}

        {tab === 'new' &&
          (workspacesExist && !native ? (
            // #364: once the host has a band, only an admin of one can found another - a device on this screen has no admin login.
            <p className="rounded-container border border-line bg-surface px-4 py-3 text-sm text-ink-muted">{t('join.moreBands')}</p>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault()
                void foundBand()
              }}
              className="space-y-3"
            >
              <input
                value={newBandName}
                onChange={(e) => setNewBandName(e.target.value)}
                placeholder={t('newBandName')}
                aria-label={t('newBandName')}
                className={`h-form w-full px-3 text-base ${INPUT}`}
              />
              {/* The founding device becomes the host, so the others can join right away (on by default, Marco 2026-12-07).
                  Off, the band stays on this device alone (solo) until a host is switched on. The browser cannot host. */}
              {native && (
                <Switch label={t('join.othersJoin')} info={t('join.othersJoinHint')} checked={othersJoin} onChange={setOthersJoin} />
              )}
              <Button variant="primary" fullWidth type="submit" disabled={founding || loadingWorkspaces || !newBandName.trim()}>
                {founding ? '…' : t('foundNew')}
              </Button>
              {foundError && <p className="text-sm text-warn">{foundError}</p>}
              {native && <p className="text-sm text-ink-faint">{t('join.hostLater')}</p>}
            </form>
          ))}

        {tab === 'backup' && <RestoreBackupTab />}
      </div>
    </div>
  )
}

/** A numbered step of picking by hand ("1 Host", "2 Band"); without a number in the browser, where the band is the only step. */
function StepHeading({ number, label }: { number?: number; label: string }) {
  return (
    <h2 className="flex items-center gap-2 text-base font-bold">
      {number !== undefined && (
        <span aria-hidden className="flex size-7 items-center justify-center rounded-full bg-accent text-sm text-accent-ink">
          {number}
        </span>
      )}
      {label}
    </h2>
  )
}
