import { useSettledVisualViewport, visibleArea } from '../lib/useVisualViewport'
import { useEffect, useRef, useState } from 'react'
import type { WorkspaceRoster, WorkspaceSummary } from 'shared-types'
import { parseJoinPayload, type JoinPayload } from '../lib/qrCode'
import { pairsWithHost, pairingConfirmation, pairWithHost, hostFingerprint } from '../lib/native'
import { useHostUrlStore } from '../store/useHostUrlStore'
import { NetworkHostList } from './NetworkHostList'
import { QrScanner } from './QrScanner'
import { useActiveProfileStore } from '../store/useActiveProfileStore'
import { useDialogStore } from '../store/useDialogStore'
import { useWorkspaceStore } from '../store/useWorkspaceStore'
import { BackToWorkingBandLink } from './BackToWorkingBandLink'
import { HostSettings } from './HostSettings'
import { useBackHandler } from '../lib/backNavigation'
import { Switch, Button, PinInput, Logo } from './ui'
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
 * "Neue Band gründen" stays equally visible on the landing step - a brand-new device knows
 * about zero workspaces (`useWorkspaceStore.ts` seeds none), so this is the very first screen
 * for someone who just downloaded the app.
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
  const promptText = useDialogStore((state) => state.promptText)
  const confirm = useDialogStore((state) => state.confirm)
  // The native app (#348) pairs with a Host first - its own origin isn't one.
  const native = pairsWithHost()
  const serverUrl = useHostUrlStore((state) => state.url)
  const [serverAddress, setHostAddress] = useState('')
  const [connectError, setConnectError] = useState<string | null>(null)

  const [busy, setBusy] = useState(false)
  const [showPasswordFallback, setShowPasswordFallback] = useState(false)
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


  // The host already hosts a band (#364): founding another needs an admin login this device
  // doesn't have yet.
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

  // Step 1: pick a band, or scan a QR to skip straight to step 3.
  return (
    <div className="fixed inset-0 z-bars flex flex-col items-center [justify-content:safe_center] gap-6 overflow-y-auto sb-app-bg sb-pad-safe text-ink" style={visibleArea(visible)}>
      <div className="w-full max-w-sm space-y-4 py-4">
        {!onClose && <BackToWorkingBandLink />}

        <div className="flex items-center gap-3">
          <Logo size={56} />
          <span className="text-xl font-bold tracking-tight">StageBoard</span>
        </div>

        <div>
          <h1 className="text-2xl font-bold">{t('join.title')}</h1>
          <p className="mt-1 text-sm text-ink-muted">
            {t('join.intro')}
          </p>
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

        {native && (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              void connectByAddress()
            }}
            className="space-y-2 rounded-container border border-line bg-surface p-3"
          >
            {serverUrl ? (
              <p className="text-base text-ink">
                {t('join.pairedWith')}
                <span className="font-semibold">{serverUrl.replace(/^https:\/\//, '')}</span>
              </p>
            ) : (
              <p className="text-sm text-ink-muted">{t('join.serverHint')}</p>
            )}
            {/* Already paired (#377): the address field is only for switching to another host,
                so it folds away instead of looking like a step that still has to be done. */}
            {serverUrl ? (
              <details>
                <summary className="cursor-pointer select-none py-3 text-sm font-medium text-ink-muted">{t('join.otherServer')}</summary>
                <div className="space-y-2">
                <div className="flex gap-2">
                  <input
                    value={serverAddress}
                    onChange={(e) => setHostAddress(e.target.value)}
                    placeholder="192.168.178.158"
                    inputMode="url"
                    className={`h-form min-w-0 flex-1 min-w-0 px-3 text-base ${INPUT_FREE}`}
                    aria-label={t('join.serverAddress')}
                  />
                  <Button className="flex-shrink-0" type="submit" disabled={!serverAddress.trim()}>
                    {t('connect')}
                  </Button>
                </div>
                {connectError && <p className="text-sm text-warn">{connectError}</p>}
                {/* #351: servers announcing themselves - searched right away while not yet paired. */}
                <NetworkHostList autoSearch={!serverUrl} onPaired={() => void loadWorkspaces()} />
                </div>
              </details>
            ) : (
              <>
              <div className="flex gap-2">
                <input
                  value={serverAddress}
                  onChange={(e) => setHostAddress(e.target.value)}
                  placeholder="192.168.178.158"
                  inputMode="url"
                  className={`h-form min-w-0 flex-1 min-w-0 px-3 text-base ${INPUT_FREE}`}
                  aria-label={t('join.serverAddress')}
                />
                <Button className="flex-shrink-0" type="submit" disabled={!serverAddress.trim()}>
                  {t('connect')}
                </Button>
              </div>
              {connectError && <p className="text-sm text-warn">{connectError}</p>}
              {/* #351: servers announcing themselves - searched right away while not yet paired. */}
              <NetworkHostList autoSearch={!serverUrl} onPaired={() => void loadWorkspaces()} />
              </>
            )}
          </form>
        )}

        <QrScanner
          onScan={(text) => {
            // The QR carries the band and its code together (InviteBandView.tsx's `buildJoinUrl`): a scan skips past the list and the
            // code. Anything that does not parse (an unrelated QR code) is ignored and scanning goes on.
            const payload = parseJoinPayload(text)
            if (!payload) return false
            void joinFromPayload(payload)
            return true
          }}
        />

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-bold uppercase tracking-widest text-ink-faint">{t('join.available')}</h2>
            <button type="button" onClick={() => void loadWorkspaces()} className="inline-flex min-h-form items-center text-sm text-ink-faint underline">
              {t('join.reload')}
            </button>
          </div>
          {loadingWorkspaces && <p className="text-sm text-ink-muted">{t('join.loading')}</p>}
          {native && !serverUrl && !loadingWorkspaces && (
            <p className="text-sm text-ink-muted">{t('join.pairFirst')}</p>
          )}
          {!loadingWorkspaces && workspaces?.length === 0 && (
            <p className="text-sm text-ink-muted">{t('join.noBands')}</p>
          )}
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
        </div>

        <div className="flex items-center gap-3">
          <div className="h-px flex-1 bg-line" />
          <span className="text-xs text-ink-faint">{t('join.or')}</span>
          <div className="h-px flex-1 bg-line" />
        </div>

        {/* #364: once the host has a band, only an admin of one can found another - a device on
            this screen has no admin login, so offering it here could only fail. The first band
            on a fresh server (or a band without any server) is still founded here. */}
        {workspacesExist ? (
          <p className="rounded-container border border-line bg-surface px-4 py-3 text-sm text-ink-muted">
            {t('join.moreBands')}
          </p>
        ) : (
          <Button fullWidth disabled={loadingWorkspaces} onClick={async () => {
              const name = await promptText(t('newBand'), { label: t('newBandName') })
              if (name?.trim()) void addWorkspace(name.trim())
            }}>
            {t('foundNew')}
          </Button>
        )}

        <div>
          <button
            type="button"
            onClick={() => setShowPasswordFallback((v) => !v)}
            className="inline-flex min-h-form items-center text-sm text-ink-faint underline"
          >
            {t('join.manual')}
          </button>
          {showPasswordFallback && (
            <form
              onSubmit={(e) => {
                e.preventDefault()
                if (fallbackWorkspaceId.trim() && username.trim() && password.trim()) {
                  joinWithPassword(fallbackWorkspaceId.trim(), username.trim(), password.trim(), isAdmin)
                }
              }}
              className="mt-2 flex flex-col gap-2"
            >
              <p className="text-sm text-ink-muted">
                {t('join.manualHint')}
              </p>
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
                  className={`h-form min-w-0 flex-1 min-w-0 px-3 ${INPUT_FREE}`}
                />
                <Button className="flex-shrink-0" type="submit">
                  OK
                </Button>
              </div>
              {/* Self-declared, not verified here - a wrong guess only mis-shows admin UI,
                  the database's roster validator is what actually enforces admin-only writes. */}
              <Switch label={t('join.isAdmin')} checked={isAdmin} onChange={setIsAdmin} />
            </form>
          )}
        </div>
        {/* A device needs no band to be a host (#962): a phone can found the band on it. Android and desktop app. */}
        {pairsWithHost() && (
          <details className="rounded-md border border-line p-3">
            <summary className="cursor-pointer text-sm text-ink-muted">{t('join.hostThisDevice')}</summary>
            <div className="pt-2">
              <HostSettings />
            </div>
          </details>
        )}
      </div>
    </div>
  )
}
