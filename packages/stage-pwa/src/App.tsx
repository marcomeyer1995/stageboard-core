import i18n from './i18n'
import { useStatusBarSizeVar } from './lib/statusBarSize'
import { ViewErrorBoundary } from './components/ViewErrorBoundary'
import { CRAMPED_TYPING_PX, useSettledTouchKeyboardOpen } from './lib/useTouchKeyboardOpen'
import { useSettledVisualViewport } from './lib/useVisualViewport'
import { useTranslation } from 'react-i18next'
import { useCallback, useEffect, useState } from 'react'
import { useMasterIdentity } from './lib/useMasterIdentity'
import { EditBarSlot } from './components/EditBarSlot'
import { AppMenu } from './components/AppMenu'
import { DashboardMenu } from './components/DashboardMenu'
import { AudioResumeOverlay } from './components/AudioResumeOverlay'
import { ReadyCheckOverlay } from './components/ReadyCheckOverlay'
import { RigCheckVerdict } from './components/RigCheckVerdict'
import { Dashboard } from './components/Dashboard'
import { DeviceRevokedScreen } from './components/DeviceRevokedScreen'
import { DialogHost } from './components/DialogHost'
import { DiscoveryBanner } from './components/DiscoveryBanner'
import { JoinBandView } from './components/JoinBandView'
import { AppUpdateBanner } from './components/AppUpdateBanner'
import { PlaybackDrivers } from './components/PlaybackDrivers'
import { followDesktopHost, followHostIfMoved, isNativeApp, pairsWithHost, pairWithOwnDesktopHost, reportHostToDesktop } from './lib/native'
import { LibraryView } from './components/LibraryView'
import { ProfileRolePickerView } from './components/ProfileRolePickerView'
import { confirmLeave, hasUnsavedChanges } from './lib/unsavedChanges'
import { RosterSetupView } from './components/RosterSetupView'
import { SystemView } from './components/SystemView'
import { getDeviceId } from './lib/deviceId'
import { useBackHandler } from './lib/backNavigation'
import type { Mode } from './lib/modes'
import { useModeDashboards } from './lib/useModeDashboards'
import { StatusBar } from './components/StatusBar'
import { type TrackedSync } from './lib/trackedSync'
import { useAudioSyncReconciler } from './lib/useAudioSyncReconciler'
import { useAutoBackupScheduler } from './lib/autoBackup'
import { startDevicesNearby } from './lib/devicesNearby'
import { useBrowserOnlineStatus } from './lib/useBrowserOnlineStatus'
import { useClockSync } from './lib/useClockSync'
import { useFullscreenOnLaunch } from './lib/useFullscreen'
import { useDeviceInfoReporter } from './lib/useDeviceInfoReporter'
import { useFlapWatch } from './lib/flapWatch'
import { useHostFollower } from './lib/useHostFollower'
import { useTargetWorldSync } from './lib/targetWorldSync'
import { useOwnAdminSync } from './lib/useOwnAdminSync'
import { followHostRole } from './host/localHost'
import { followDesktopHostRole } from './host/desktopHost'
import { followNetworkStay } from './lib/networkStay'
import { useDiscoveryTrigger } from './lib/useDiscoveryTrigger'
import { useHardwareDetection } from './lib/useHardwareDetection'
import { useReadyCheckResponder } from './lib/useReadyCheckResponder'
import { useMasterHeartbeatReporter } from './lib/useMasterHeartbeatReporter'
import { usePresenceReporter } from './lib/usePresenceReporter'
import { useShowLogTracker } from './lib/useShowLogTracker'
import { useRigCheckDriver, useRigCheckReporter } from './lib/rigCheck'
import { useFrontAppClaim } from './lib/useFrontAppClaim'
import { useOutputPlan } from './lib/useOutputPlan'
import { useGigWifiLock } from './lib/useGigWifiLock'
import { usePlaybackKeepAlive } from './lib/usePlaybackKeepAlive'
import { useRigCheckMeasurer } from './lib/rigCheckMeasure'
import { useWakeLock } from './lib/useWakeLock'
import { useWorkspaceResource } from './lib/useWorkspaceResource'
import { useOpusConvertJobs } from './lib/useOpusConvertJobs'
import { startWorkspaceSync } from './lib/workspaceDb'
import { getAutomaticHostUrl } from './lib/hostUrl'
import { useHostContactStore } from './lib/hostContact'
import { useHostUrlStore } from './store/useHostUrlStore'
import { useActiveProfileStore } from './store/useActiveProfileStore'
import { useDashboardsStore } from './store/useDashboardsStore'
import { useDeviceTransportConfigStore } from './store/useDeviceTransportConfigStore'
import { useDeviceTriggerListenerStore } from './store/useDeviceTriggerListenerStore'
import { useDevicesStore } from './store/useDevicesStore'
import { useDiscoverySessionStore } from './store/useDiscoverySessionStore'
import { useEditModeStore } from './store/useEditModeStore'
import { FlashOverlay } from './components/FlashOverlay'
import { useSavedLoopsStore } from './store/useSavedLoopsStore'
import { useSwitchesStore } from './store/useSwitchesStore'
import { useMidiControllerRulesStore } from './store/useMidiControllerRulesStore'
import { useOscInputRulesStore } from './store/useOscInputRulesStore'
import { useAlignmentStore } from './store/useAlignmentStore'
import { useLatencyProfilesStore } from './store/useLatencyProfilesStore'
import { useStageMapStore } from './store/useStageMapStore'
import { useAudioRouteStore } from './store/useAudioRouteStore'
import { useLogicalDevicesStore } from './store/useLogicalDevicesStore'
import { usePluginsStore } from './store/usePluginsStore'
import { usePresenceStore } from './store/usePresenceStore'
import { useDeviceStateStore } from './store/useDeviceStateStore'
import { useAddonDeviceInputs } from './lib/addonWork/deviceInputs'
import { useAddonDeviceSockets } from './lib/addonWork/deviceSockets'
import { useProfilesStore } from './store/useProfilesStore'
import { hideBootScreen } from './lib/bootScreen'
import { useRosterSetupStore } from './store/useRosterSetupStore'
import { useSetlistsStore } from './store/useSetlistsStore'
import { useAsyncJobsStore } from './store/useAsyncJobsStore'
import { useShowLogStore } from './store/useShowLogStore'
import { usePracticeLogStore } from './store/usePracticeLogStore'
import { useBandSettingsStore } from './store/useBandSettingsStore'
import { useOwnDesignsStore } from './store/useOwnDesignsStore'
import { useShowStateStore } from './store/useShowStateStore'
import { useSongsStore } from './store/useSongsStore'
import { useSongVariantsStore } from './store/useSongVariantsStore'
import { deriveSyncStatus, useSyncStore } from './store/useSyncStore'
import { useWorkspaceStore } from './store/useWorkspaceStore'
import { IconButton, PrepTier } from './components/ui'

// Stable references, not inline lambdas - useWorkspaceResource's effect depends on these by
// identity, so a fresh arrow function on every render would re-run it on every render too,
// not just on a real workspace change.
async function noopInit() {}
function noopStart(): TrackedSync | null {
  return null
}

/** The add-on methods of this device, loaded when first needed (they bring every built-in add-on's script). */
const localAddonMethodsOnDemand = () => import('./lib/addonWork').then((module) => module.localAddonMethods)

function App() {
  const { t } = useTranslation('statusbar')
  // This device's status bar size (System → Statusleiste) for everything that takes the bar's place.
  useStatusBarSizeVar()
  const [mode, setModeNow] = useState<Mode>('boards')
  // Switching the screen (☰ menu, Back) closes whatever editor is open - ask first if it has
  // unsaved changes (Marco, 2026-10-07: never lose edits silently).
  const setMode = (next: Mode) => {
    if (next === mode) return
    if (!hasUnsavedChanges()) return setModeNow(next)
    void confirmLeave().then((ok) => ok && setModeNow(next))
  }
  const [menuOpen, setMenuOpen] = useState(false)
  // The bento menu top right on dashboards (docs/15 D8).
  const [dashboardMenuOpen, setDashboardMenuOpen] = useState(false)
  // The symbol that opened a drawer closes it again; only one drawer at a time.
  const toggleMenu = () => {
    setDashboardMenuOpen(false)
    setMenuOpen((open) => !open)
  }
  const toggleDashboardMenu = () => {
    setMenuOpen(false)
    setDashboardMenuOpen((open) => !open)
  }
  // Finishing a dashboard edit that started in the bento menu leads back to its list.
  const reopenMenuEditing = useEditModeStore((state) => state.reopenMenuEditing)
  useEffect(() => {
    if (reopenMenuEditing) setDashboardMenuOpen(true)
  }, [reopenMenuEditing])
  // Native app: if the paired host moved to another address (new router at the venue), find it
  // by its certificate and follow (#351) - on start and whenever the network comes back.
  useEffect(() => {
    if (!pairsWithHost()) return
    void pairWithOwnDesktopHost()
    const stopReporting = reportHostToDesktop()
    const stopFollowingOwnHost = followDesktopHost()
    const follow = () => void followHostIfMoved()
    follow()
    window.addEventListener('online', follow)
    return () => {
      window.removeEventListener('online', follow)
      stopReporting()
      stopFollowingOwnHost()
    }
  }, [])
  // Back from Bibliothek/System returns to the Boards (#341); on the dashboard it does nothing.
  useBackHandler(mode !== 'boards' ? () => setMode('boards') : null)
  const activeWorkspaceId = useWorkspaceStore((state) => state.activeWorkspaceId)
  const hasAnyWorkspace = useWorkspaceStore((state) => state.workspaces.length > 0)
  const activeWorkspacePassword = useWorkspaceStore(
    (state) => state.workspaces.find((w) => w.id === state.activeWorkspaceId)?.password,
  )
  const activeWorkspaceIsAdmin = useWorkspaceStore(
    (state) => state.workspaces.find((w) => w.id === state.activeWorkspaceId)?.isAdmin ?? false,
  )
  const activeWorkspaceUsername = useWorkspaceStore(
    (state) => state.workspaces.find((w) => w.id === state.activeWorkspaceId)?.username,
  )
  // undefined: never decided yet (show ProfileRolePickerView below) - distinct from '',
  // "explicitly chose no profile" (see useActiveProfileStore.ts).
  const activeProfileId = useActiveProfileStore((state) => state.byWorkspace[activeWorkspaceId])
  const rosterSetupDone = useRosterSetupStore((state) => state.completedFor[activeWorkspaceId] ?? false)
  // Set only by addWorkspace (the founding device), never by joinAsMember/activateProfile/
  // joinWithPassword - see needsRosterSetup's doc comment below.
  const foundedHere = useWorkspaceStore(
    (state) => state.workspaces.find((w) => w.id === state.activeWorkspaceId)?.ownProfileId !== undefined,
  )
  const isEditingDashboard = useEditModeStore((state) => state.isEditing)
  const syncStatus = useSyncStore((state) => deriveSyncStatus(state.streams, state.browserOffline))
  const { active: activeDashboard } = useModeDashboards()
  useFullscreenOnLaunch()
  useWakeLock()
  // Typing with almost no room left (a phone in landscape, keyboard up: ~140 px): the status bar
  // steps aside for the text lines - back the moment the keyboard goes down (Marco, 2026-10-29).
  const typingVisible = useSettledVisualViewport()
  const typingKeyboardUp = useSettledTouchKeyboardOpen()
  const typingCramped = typingKeyboardUp && (typingVisible?.height ?? Infinity) < CRAMPED_TYPING_PX
  useBrowserOnlineStatus()
  useShowLogTracker()
  useRigCheckDriver()
  // Several apps on one device: the one in front plays (stage map, 2026-11-07).
  useFrontAppClaim()
  useOutputPlan()
  // Gig: Wi-Fi without power saving, so a pushed Play arrives on time (2026-11-08).
  useGigWifiLock()
  // Plays on with the screen locked: Android foreground service (N1, 2026-11-10).
  usePlaybackKeepAlive()
  useRigCheckReporter()
  useRigCheckMeasurer()
  useAutoBackupScheduler()
  // Every device announces itself and hears the others (#1131, docs/39).
  useEffect(() => {
    void startDevicesNearby()
  }, [])

  // The one and only live the database sync for the whole app (see workspaceDb.ts) - every store
  // below still runs its own init (loading + a local, filtered change listener for just its
  // own document kind), but none of them starts an independent remote sync anymore. No
  // credentials stored yet (JoinBandView below hasn't been completed) just means no sync
  // starts - joining re-triggers this.
  // The paired Host: a switch to another one must restart the sync against it (#897).
  // ...and so must the host coming back after it was unreachable: its old connections hang without an error (hostContact.ts).
  const hostReconnects = useHostContactStore((state) => state.reconnects)
  const hostUrl = useHostUrlStore((state) => state.url) ?? getAutomaticHostUrl()
  const hostKey = `${hostUrl ?? ''}#${hostReconnects}`
  const startSync = useCallback(
    (workspaceId: string): TrackedSync | null => {
      if (!activeWorkspacePassword || !activeWorkspaceUsername) return null
      // Per-person-accounts follow-up: the username is whatever this device's own personal
      // account turned out to be (stored per-Workspace, no longer a fixed derivable formula -
      // see useWorkspaceStore.ts's doc comment on `Workspace.username`).
      return startWorkspaceSync(
        workspaceId,
        {
          username: activeWorkspaceUsername,
          password: activeWorkspacePassword,
        },
        hostUrl,
      )
    },
    [activeWorkspacePassword, activeWorkspaceUsername, hostUrl],
  )
  // hostKey: the sync starts again when the host comes back after it was unreachable (hostContact.ts).
  useWorkspaceResource(noopInit, startSync, activeWorkspaceId, hostKey)

  useWorkspaceResource(useSongsStore((state) => state.init), noopStart, activeWorkspaceId)
  useWorkspaceResource(useSongVariantsStore((state) => state.init), noopStart, activeWorkspaceId)
  useWorkspaceResource(useSetlistsStore((state) => state.init), noopStart, activeWorkspaceId)
  useWorkspaceResource(useShowStateStore((state) => state.init), noopStart, activeWorkspaceId, hostKey)
  useWorkspaceResource(usePluginsStore((state) => state.init), noopStart, activeWorkspaceId, hostKey)
  useWorkspaceResource(useDevicesStore((state) => state.init), noopStart, activeWorkspaceId)
  const myDeviceRevoked = useDevicesStore((state) => state.devices.find((d) => d.id === getDeviceId())?.revoked ?? false)
  useWorkspaceResource(useLogicalDevicesStore((state) => state.init), noopStart, activeWorkspaceId)
  useWorkspaceResource(useDeviceTransportConfigStore((state) => state.init), noopStart, activeWorkspaceId)
  useWorkspaceResource(useLatencyProfilesStore((state) => state.init), noopStart, activeWorkspaceId)
  useWorkspaceResource(useStageMapStore((state) => state.init), noopStart, activeWorkspaceId)
  useWorkspaceResource(useAlignmentStore((state) => state.init), noopStart, activeWorkspaceId)
  useWorkspaceResource(useMidiControllerRulesStore((state) => state.init), noopStart, activeWorkspaceId)
  useWorkspaceResource(useOscInputRulesStore((state) => state.init), noopStart, activeWorkspaceId)
  useWorkspaceResource(useSwitchesStore((state) => state.init), noopStart, activeWorkspaceId, hostKey)
  useWorkspaceResource(useSavedLoopsStore((state) => state.init), noopStart, activeWorkspaceId)
  useWorkspaceResource(useDashboardsStore((state) => state.init), noopStart, activeWorkspaceId)
  useWorkspaceResource(useProfilesStore((state) => state.init), noopStart, activeWorkspaceId)
  useWorkspaceResource(useWorkspaceStore((state) => state.initNameSync), noopStart, activeWorkspaceId)
  useWorkspaceResource(useShowLogStore((state) => state.init), noopStart, activeWorkspaceId)
  useWorkspaceResource(usePracticeLogStore((state) => state.init), noopStart, activeWorkspaceId)
  useWorkspaceResource(useBandSettingsStore((state) => state.init), noopStart, activeWorkspaceId)
  useWorkspaceResource(useOwnDesignsStore((state) => state.init), noopStart, activeWorkspaceId)
  useWorkspaceResource(useAsyncJobsStore((state) => state.init), noopStart, activeWorkspaceId)
  useWorkspaceResource(usePresenceStore((state) => state.init), noopStart, activeWorkspaceId, hostKey)
  // The live state of the band's devices that add-ons publish (docs/32 §8): what a `device.panel` binds to.
  useWorkspaceResource(useDeviceStateStore((state) => state.init), noopStart, activeWorkspaceId, hostKey)
  // A desk plugged in here: what it sends goes to its add-on, which publishes its state for the band (docs/32 §8).
  useAddonDeviceInputs(localAddonMethodsOnDemand)
  // A network desk routed here (a Ui24R): this device holds its connection for its add-on.
  useAddonDeviceSockets(localAddonMethodsOnDemand)
  // Device Ledger's live diagnostic *subscription* is deliberately NOT wired here - unlike
  // usePresenceStore just above, it's opened only while DeviceLedgerView.tsx is actually
  // mounted (see useDeviceInfoStore.ts's own doc comment: this app already sits near Chrome's
  // 6-connections-per-origin cap with its existing always-on SSE streams, found live when a 6th
  // one starved useDeviceInfoReporter.ts's own report POSTs of a connection entirely).
  useWorkspaceResource(useDeviceTriggerListenerStore((state) => state.init), noopStart, activeWorkspaceId, hostKey)
  useWorkspaceResource(useDiscoverySessionStore((state) => state.init), noopStart, activeWorkspaceId, hostKey)
  useAudioSyncReconciler(activeWorkspaceId)
  useClockSync()
  // Which output this device's audio goes to - the key of its audio latency profile (#491).
  useEffect(() => useAudioRouteStore.getState().start(), [])
  useReadyCheckResponder()
  // A track the host could not convert to Ogg Opus: this device does (#822).
  useOpusConvertJobs()
  useHardwareDetection()
  useDiscoveryTrigger()
  // BandManagementView.tsx's presence indicators (see #21 ninth follow-up, at Marco's explicit
  // request) - reports only while a *real* profile is active, matching activeProfileId's own
  // '' vs undefined distinction (useActiveProfileStore.ts's doc comment) - neither "never
  // decided yet" nor "explicitly no profile" should show this device as anyone in particular.
  usePresenceReporter(activeWorkspaceId, activeProfileId || undefined)
  // Master-Token liveness (#32): beats while this device holds the token and its sync works -
  // not gated on the self-check below, which needs these very beats to confirm itself (#378).
  useMasterHeartbeatReporter(
    activeWorkspaceId,
    useShowStateStore((state) => state.holdsToken && state.selfCheck !== 'sync-error' && state.selfCheck !== 'offline'),
  )
  useMasterIdentity()
  // Device Ledger's per-device report (useDeviceInfoReporter.ts, Marco's explicit request) -
  // deliberately unconditional on `activeProfileId`, unlike presence just above: "the app is
  // open but no profile is picked yet" is itself a state the Device Ledger should show, not
  // hide (see that file's own doc comment).
  useDeviceInfoReporter(activeWorkspaceId)
  // Counts MIDI ports that come and go for the map's "unstable" marking (#1036) - also while "Prüfen" is closed; plain module state.
  useFlapWatch(activeWorkspaceId)
  // The host with the highest epoch is the one to follow (host backup, #916).
  useHostFollower()
  useTargetWorldSync()
  // Admin rights given or taken by another admin reach this device's own gate (#978).
  useOwnAdminSync()
  // This device as the band's host (#1132): when the stage map names it, or it hosts the band it founded - and its owner lets it.
  useEffect(() => {
    followHostRole()
    followDesktopHostRole()
    // The network this device stays on (#1087), taken again after a restart.
    followNetworkStay()
  }, [])

  // Three full-screen gates before the normal mode tabs (see #21, and the #21 follow-up that
  // added needsRosterSetup): join/found the band first (no band at all yet), then - only for a
  // founding admin whose roster is still empty - build the roster, then pick a profile
  // (activeProfileId was never decided). The founding admin's real first task is populating the
  // roster, not landing on a picker whose only guidance for an empty list is "go do this in the
  // menu instead" - a plain member joining an already-populated band skips straight from
  // needsJoin to needsProfile, unaffected. All three stay reachable again later
  // (BandManagementView.tsx's "Band" tab - band/profile switching plus every roster control,
  // 2026-09-02 follow-up), this only covers the very first time.
  //
  // needsJoin deliberately checks "no band at all" (`workspaces.length === 0`), not "no
  // credentials yet" (`!activeWorkspacePassword`) - see the Tier-A local-only-founding
  // follow-up: a solo-founded band has no credentials for a long time on purpose (never
  // connected to a host), and that's a legitimate steady state, not an interrupted join.
  //
  // 2026-09-02 fifth follow-up, at Marco's explicit request, after this destroyed his real
  // S.O.A.T. workspace: `foundedHere` added here alongside `rosterSetupDone`, replacing an
  // earlier `profileCount === 0` attempt at the same fix (reverted - it broke the sixth
  // follow-up's multi-step founding wizard below, which deliberately keeps this screen open
  // *while* `profiles.length` grows past 0). `rosterSetupDone` is local, per-*device* state
  // (useRosterSetupStore's own doc comment: "not derived from profiles.length > 0" -
  // deliberately, so an admin adding several members in one founding sitting doesn't get
  // bumped ahead after just the first one). That's fine for the device that actually founded
  // the band, but the universal admin-recovery code (RosterMemberSchema's doc comment in
  // shared-types) means an admin can now land on a *device that never personally founded this
  // workspace at all* - which read `rosterSetupDone` as false and sent an admin of an
  // already-populated, already-real band back into "build your roster from scratch". Its "Neu
  // anfangen" escape hatch deletes the *entire remote workspace* (RosterSetupView.tsx's own doc
  // comment: only ever meant for "typo in the band name, nobody's been added yet") - reached
  // here for a real, populated band, that's how S.O.A.T. was actually destroyed. `foundedHere`
  // (`Workspace.ownProfileId` is set only by `addWorkspace`, never by
  // joinAsMember/activateProfile/joinWithPassword - useWorkspaceStore.ts's doc comment) is a
  // timing-independent fix, unlike the reverted `profileCount === 0` attempt: a recovering
  // admin never sees this screen at all, regardless of how far local sync has gotten.
  // RosterSetupView.tsx's own fix (only offering "Neu anfangen" while `profiles.length === 0`)
  // remains the actual backstop against the delete itself, for anyone who somehow still lands
  // here for a populated workspace (e.g. `rosterSetupDone` cleared on the founder's own device).
  const needsJoin = !hasAnyWorkspace
  const needsRosterSetup = !needsJoin && activeWorkspaceIsAdmin && !rosterSetupDone && foundedHere
  const needsProfile = !needsJoin && !needsRosterSetup && activeProfileId === undefined
  const inOnboarding = needsJoin || needsRosterSetup || needsProfile
  // The start screen (index.html, #783) stays until the band is open - or there is none to open.
  const profilesLoaded = useProfilesStore((state) => state.loaded)
  const bootReady = needsJoin || profilesLoaded || myDeviceRevoked
  useEffect(() => {
    if (bootReady) hideBootScreen()
  }, [bootReady])
  // The status bar is on every screen except onboarding, unless the dashboard shown in Live
  // switched it off (Dashboard.statusBar === false).
  const showStatusBar = !inOnboarding && !typingCramped && !(mode === 'boards' && activeDashboard?.statusBar === false)

  // The Device Ledger's admin "kick" (DeviceLedgerView.tsx, Marco's explicit request) - takes
  // priority over even needsJoin/needsRosterSetup/needsProfile above, since a revoked device
  // shouldn't be able to progress through onboarding either. Purely a render gate reacting to
  // this device's own synced `revoked` flag - see DeviceRevokedScreen.tsx's own doc comment for
  // why nothing more (no credential wipe, no forced logout) is needed here.
  // Per-frame playback hooks live in their own component (PlaybackDrivers.tsx) so a playing
  // song doesn't re-render this whole tree 60 times a second; mounted on every screen as before.
  const drivers = <PlaybackDrivers footswitchActive={mode === 'boards' && !isEditingDashboard} />

  if (myDeviceRevoked)
    return (
      <>
        {drivers}
        <DeviceRevokedScreen />
      </>
    )

  // h-full, not h-dvh: #root already keeps the notch area free with its padding - a full
  // screen height on top of that pushed the bottom of the dashboard off the screen.
  return (
    <div className="flex h-full flex-col">
      {drivers}
      {/* While a dashboard is edited, its edit bar takes the status bar's place (#370) - also on a
          dashboard that hides the status bar - so the grid keeps its show-mode size. */}
      {mode === 'boards' && isEditingDashboard && !inOnboarding ? (
        <EditBarSlot />
      ) : (
        showStatusBar && (
          <StatusBar screen={mode} menuOpen={menuOpen} dashboardsOpen={dashboardMenuOpen} onOpenMenu={toggleMenu} onOpenDashboards={toggleDashboardMenu} />
        )
      )}
      {/* The screens fill what the status bar leaves (h-full, not their own h-dvh). */}
      <div className="relative min-h-0 flex-1">
        {needsJoin && <JoinBandView />}
        {needsRosterSetup && <RosterSetupView />}
        {needsProfile && <ProfileRolePickerView />}
        {!inOnboarding && (
          <>
            {/* One failing screen must not take the whole app down (a black screen on stage): each is guarded and starts fresh when another is opened. */}
            {mode === 'boards' && (
              <ViewErrorBoundary resetKey="boards">
                <Dashboard />
              </ViewErrorBoundary>
            )}
            {/* Set-up screens: the Vorbereitung size tier (docs/15 D10) - 40 px controls, 14 px secondary lines. */}
            {mode === 'library' && (
              <ViewErrorBoundary resetKey="library">
                <PrepTier>
                  <LibraryView onGoToBoards={() => setModeNow('boards')} />
                </PrepTier>
              </ViewErrorBoundary>
            )}
            {mode === 'system' && (
              <ViewErrorBoundary resetKey="system">
                <PrepTier>
                  <SystemView />
                </PrepTier>
              </ViewErrorBoundary>
            )}
          </>
        )}

        {/* Band, Theme, Fullscreen, Edit-Lock and screen navigation live behind one menu
            button, not as permanently visible controls: none of them is touched often, and
            at a real touch-target size they don't fit along one edge anyway. Hidden entirely
            while the dashboard is unlocked for editing - it used to sit exactly where a
            bottom-of-grid widget's resize handle needed to be, and the edit toolbar's own
            "Bearbeiten beenden" button is already the way back out. Also hidden during all three onboarding
            gates above: each one is already fully self-sufficient (join, create-a-band, and the
            password fallback on JoinBandView; adding members on RosterSetupView; picking a
            profile on ProfileRolePickerView), and the menu's Band/Profil/Sync sections either
            have nothing real to show yet or just duplicate whichever gate is already the entire
            screen - only confusing, not-yet-functional controls during onboarding. */}
        {/* Where the status bar is hidden (a dashboard can switch it off): ☰ and the bento menu
            stay in the two top corners, so nobody is ever locked out (docs/15 D8, Marco
            2026-10-16 - before, one floating menu button bottom right). They sit exactly where they
            are in the status bar, in its empty place (Dashboard keeps it free, 2026-10-17). */}
        {!showStatusBar && !isEditingDashboard && !inOnboarding && !typingCramped && (
          <>
            {/* Above the drawers, so the same button closes them again (Marco, 2026-10-16). */}
            <div className="absolute left-2 top-0 z-dialog">
              <IconButton
                icon="menu"
                label={t('openMenu')}
                size="stage"
                aria-pressed={menuOpen}
                className={`relative ${menuOpen ? '!bg-accent !text-accent-ink' : 'opacity-90'}`}
                onClick={toggleMenu}
              />
              {/* Discreet at-a-glance sync status (see #33) - a dot, since this button is always on screen. */}
              <span
                title={i18n.t(`common:sync.${syncStatus}`)}
                className={`pointer-events-none absolute right-1 top-1 h-2 w-2 rounded-full ${
                  {
                    idle: 'bg-ok',
                    syncing: 'bg-info animate-pulse',
                    offline: 'bg-ink-faint',
                    error: 'bg-danger',
                  }[syncStatus]
                }`}
              />
            </div>
            {mode === 'boards' && (
              <div className="absolute right-2 top-0 z-dialog">
                <IconButton
                  icon="dashboards"
                  label={t('openDashboards')}
                  size="stage"
                  aria-pressed={dashboardMenuOpen}
                  className={dashboardMenuOpen ? '!bg-accent !text-accent-ink' : 'opacity-90'}
                  onClick={toggleDashboardMenu}
                />
              </div>
            )}
          </>
        )}

        {/* Below the status bar, inside the screen area (Marco, 2026-10-16): ☰ and the nine dots
            stay in sight and close their drawer again. */}
        {menuOpen && !inOnboarding && <AppMenu mode={mode} onSelectMode={setMode} onClose={() => setMenuOpen(false)} clearCornerButtons={!showStatusBar} />}
        {dashboardMenuOpen && !inOnboarding && mode === 'boards' && <DashboardMenu onClose={() => setDashboardMenuOpen(false)} clearCornerButtons={!showStatusBar} />}
      </div>

      <DialogHost />
      <FlashOverlay />
      <DiscoveryBanner />
      {isNativeApp() && <AppUpdateBanner />}
      <AudioResumeOverlay />
      <ReadyCheckOverlay />
      <RigCheckVerdict />
    </div>
  )
}

export default App
