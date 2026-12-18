import i18n from '../i18n'
import { hostFetch } from '../lib/hostFetch'
import type { LocalChangesHandle } from '../lib/localChanges'
import { create } from 'zustand'
import type { ActiveWorkspaceAdmins, AdminPinProof, HostInfo, WorkspaceRoster, WorkspaceSummary } from 'shared-types'
import { getDeviceId } from '../lib/deviceId'
import { randomId } from '../lib/id'
import { pairsWithHost } from '../lib/native'
import { getHostUrl } from '../lib/hostUrl'
import { capabilityRefusal } from '../lib/capabilityRefusal'
import { hostRefusalText } from '../lib/hostMessage'
import { destroyLocalWorkspaceDb } from '../lib/workspaceDb'
import { getWorkspaceAccessDoc, watchWorkspaceAccessDoc } from '../lib/workspaceAccessDoc'
import { createJSONStorage, persist } from 'zustand/middleware'
import { durableStateStorage } from '../lib/durableStorage'
import { useDialogStore } from './useDialogStore'


export interface Workspace {
  id: string
  name: string
  /** the database password for this workspace's sync user (see #12). Undefined until either
   * `addWorkspace` provisions it (new workspace) or `joinWithPassword`/`joinAsMember` records
   * one entered for an already-existing workspace (join flow). */
  password?: string
  /** This device's own personal the database username (per-person-accounts follow-up) - no longer
   * derivable from a fixed formula the way `workspaceUsername()` used to be, since every
   * roster member now has their own account. Always set alongside `password`. */
  username?: string
  /** The roster `Profile.id` of the founder's own first profile, set only by `addWorkspace`
   * (the founder's own profile reuses the id `RosterSetupView.tsx`/`useProfilesStore.ts`'s
   * `create` mints) - `App.tsx`'s `foundedHere` reads this as "did *this device* found this
   * workspace", not "does this device know its own profileId". `joinAsMember`/`activateProfile`
   * must never set this (found live, 2026-09-10, second time: a first attempt at making them do
   * so - so a repairing/rejoining device could know its own profileId too - made every such
   * device misread itself as `foundedHere`, landing on RosterSetupView.tsx's founding wizard for
   * an already-real, already-populated band; its "Neu anfangen" escape hatch deletes the entire
   * remote workspace, which is exactly how Marco's real S.O.A.T. workspace was destroyed the
   * first time this same class of bug was hit, per `App.tsx`'s own `needsRosterSetup` comment).
   * Any device other than the founder's should derive its own profileId via
   * `deriveOwnProfileId` below instead, on demand, never persisted here. */
  ownProfileId?: string
  /** Whether this device's account holds the admin role. the database enforces the real
   * consequences of this itself (`_design/roster`'s validator checks `userCtx.roles`, not this
   * flag) - `isAdmin` here only decides what the UI *offers*; a wrong value here can't grant
   * unearned access, only mis-show/hide controls that would fail server-side anyway. */
  isAdmin?: boolean
  /** Who holds the Master-Token in this band (#85), synced from its `workspace:access` doc. */
  masterMode?: 'device' | 'account'
  /** Set up again on this device from a backup and not on a host yet (#1126): switching a host on for it asks whether to repair
   * the band (same id and band code) or to make a fresh copy. Never `ownProfileId` for such a band - it was not founded here. */
  restored?: boolean
}

/** The message for a 429 from the Host's temporary admin-PIN lockout, with how long is
 * left (its `Retry-After`, in seconds) rounded up to whole minutes. */
function pinLockoutMessage(response: Response): string {
  const seconds = Number(response.headers.get('retry-after'))
  const minutes = Number.isFinite(seconds) && seconds > 0 ? Math.max(1, Math.ceil(seconds / 60)) : null
  return i18n.t('band:err.lockout') + (minutes ? i18n.t('band:err.retryIn', { minutes }) : i18n.t('band:err.retryLater'))
}

/**
 * Recovers this device's own `Profile.id` on demand for any device that isn't the founder (see
 * `ownProfileId`'s own doc comment for why that field itself must stay untouched by anything but
 * `addWorkspace`) - parses it back out of `username`, which node-host's `deviceUsername()`
 * (workspaceProvisioning.ts) always builds as `stageboard-<workspaceId>-<profileId>~<deviceId>`.
 * Matching the known `workspace.id` and `deviceId` as an exact prefix/suffix (rather than
 * splitting on `-` generally) is what makes this safe even though both `workspaceId` and
 * `profileId` can themselves contain hyphens.
 *
 * Found live, 2026-09-09, second gap on the same tablet: a device founded before the
 * per-device-account migration (`resolveOutcome`'s doc comment, node-host/src/index.ts,
 * 2026-09-04) never got a `~<deviceId>`-suffixed `deviceUsername` at all - its `username` is
 * still the bare `memberUsername` anchor (`stageboard-<workspaceId>-<profileId>`, no `~`). For
 * that legacy shape the *entire* remainder after the workspace prefix already *is* the
 * profileId (nothing else was ever appended), so it's recovered the same way, just without a
 * suffix to also strip - gated on the remainder containing no `~` so a normal (but
 * mismatched-device) `deviceUsername` doesn't fall through and get misread as this device's own.
 *
 * Returns null if `username` is missing entirely (never joined) or doesn't match this device's
 * own account for some other reason - callers should treat that the same as "unknown".
 */
export function deriveOwnProfileId(workspace: Pick<Workspace, 'id' | 'username'>, deviceId: string): string | null {
  if (!workspace.username) return null
  const prefix = `stageboard-${workspace.id}-`
  if (!workspace.username.startsWith(prefix)) return null
  const remainder = workspace.username.slice(prefix.length)

  const suffix = `~${deviceId}`
  if (workspace.username.endsWith(suffix)) return workspace.username.slice(prefix.length, workspace.username.length - suffix.length)

  return remainder.includes('~') ? null : remainder
}

interface WorkspaceState {
  workspaces: Workspace[]
  activeWorkspaceId: string
  setActiveWorkspace: (id: string) => void
  /** Local-only, no network call: keeps `Workspace.isAdmin` (this device's own admin-UI gate)
   * in sync with the roster whenever *this device's own* profile's admin bit changes -
   * useProfilesStore.ts's `updateStageRoles` calls this right after a successful
   * setMemberAdmin, so a device that just demoted itself loses its admin controls
   * immediately instead of continuing to offer actions that would now 403. */
  setLocalAdminFlag: (workspaceId: string, isAdmin: boolean) => void
  addWorkspace: (name: string) => Promise<Workspace | null>
  /** A band set up again on this device from a backup (#1126), its data already written: listed and active, without a host
   * until one is switched on for it. Whoever restored it knew the band code, so this device may change it like an admin. */
  addRestoredWorkspace: (id: string, name: string) => void
  /** A restored band (#1126) founded on a host - as itself with its own band code (repair) or, after `moveRestoredWorkspace`, as a
   * fresh copy with a new one (no `accessCode`). `founderId`: the person this device picked, who gets an admin login. */
  connectRestoredWorkspace: (workspaceId: string, serverUrl: string, founderId: string, accessCode?: string) => Promise<boolean>
  /** The restored band's audio is on its host: it is an ordinary band from now on. Until then (`restored` with a login) the
   * band page offers to hand the audio over again - an app closed mid-upload goes on there. */
  finishRestoredWorkspace: (workspaceId: string) => void
  /** A fresh copy's new id in this device's list (#1126) - its data already copied there. */
  moveRestoredWorkspace: (fromId: string, toId: string) => void
  /** Provisions this already-locally-founded workspace's founder account against a real
   * Host for the first time (see the Tier-A local-only-founding follow-up) - the
   * workspace/founder ids were already decided locally at founding time, so this just calls the
   * same `POST /workspaces` route `addWorkspace` calls for a brand-new one, only later. Does
   * NOT touch any other roster member's account - useProfilesStore.ts's `connectToHost`
   * calls this first, then provisions everyone else via `createMember`. */
  connectWorkspace: (workspaceId: string, serverUrl: string) => Promise<boolean>
  deleteWorkspace: (id: string) => Promise<boolean>
  /** Renames a workspace (#58). A local-only workspace (Tier-A follow-up, no `username` -
   * nothing has ever been provisioned server-side) has no other device that could ever see a
   * stale name, so this just edits `name` locally, same as before this feature existed. A
   * server-connected one goes through node-host's admin-verified `POST
   * /workspaces/:id/name`, which writes the workspace's `workspace:access` doc - the same one
   * that already replicates to every joined device via the ordinary workspace-db sync, so this
   * is the one write that makes the new name actually reach everyone (see `initNameSync`
   * below for the receiving side on other devices, and the `warum entfernt` section of #58 for
   * why the original client-only rename couldn't). Admin-only; `false` on failure. */
  renameWorkspace: (id: string, name: string) => Promise<boolean>
  /** Sets who holds the Master-Token (#85) - admin-only, through node-host like renaming. */
  setMasterMode: (id: string, masterMode: 'device' | 'account') => Promise<boolean>
  /** Starts (or restarts, cancelling any previous one) a live watch on the active workspace's
   * `workspace:access` doc, keeping this device's own cached `Workspace.name` in sync whenever
   * *another* device renames the band (`renameWorkspace` above already updates this device's
   * own copy directly on success, so this is only for picking up someone *else's* rename).
   * Local-only, no network call of its own - rides the workspace-db sync that's already
   * running. No-ops for a workspace that's never had a `workspace:access` doc (local-only, or
   * an old workspace not yet backfilled). Called once per active-workspace change from
   * App.tsx, mirroring every other workspace-scoped store's `init`. */
  initNameSync: (workspaceId: string) => Promise<void>
  /** "Von diesem Gerät entfernen" (2026-09-02 thirteenth follow-up, at Marco's explicit
   * request) - the non-destructive counterpart to `deleteWorkspace`: drops this workspace from
   * this device's own list and wipes its local PouchDB data (`destroyLocalWorkspaceDb`), but
   * never touches the host at all - unlike `deleteWorkspace`, not admin-only, since it's
   * purely a local housekeeping action. Re-joining later (the band's own standing access code)
   * pulls everything fresh again. */
  removeWorkspaceLocally: (id: string) => Promise<void>
  joinWithPassword: (id: string, username: string, password: string, isAdmin: boolean) => void
  createMember: (
    workspaceId: string,
    options: { profileId: string; password?: string; isAdmin?: boolean },
  ) => Promise<{ username: string; password: string } | null>
  setMemberAdmin: (workspaceId: string, profileId: string, isAdmin: boolean) => Promise<boolean>
  removeMember: (workspaceId: string, profileId: string) => Promise<boolean>
  /** Resets *another* admin's PIN to a fresh, human-relayable 4-digit one (2026-08-31, the
   * "another admin's session is available" escape hatch for a locked-out admin). 2026-09-02
   * second follow-up: only meaningful for an admin target now - a non-admin has no PIN at all
   * (`RosterMemberSchema`'s doc comment in shared-types), server-side rejects a non-admin
   * target. `null` on failure (not this workspace's admin, target not an admin, or
   * unreachable). */
  resetMemberPassword: (workspaceId: string, profileId: string) => Promise<{ username: string; password: string } | null>
  /** Self-assigns or changes *this device's own* 4-digit admin PIN (2026-09-02 second
   * follow-up, at Marco's explicit request: "Bei Admins ... [ein] 4 stelliger Code, der selbst
   * vergeben werden kann"). Strictly self-service - only works while this device is already
   * authenticated as the exact admin profile being changed (uses its own current
   * `password` as proof); to set someone *else's* PIN, use `resetMemberPassword` instead.
   * `null` on failure (not currently this profile, wrong current PIN, or unreachable). */
  setOwnPin: (workspaceId: string, profileId: string, newPin: string) => Promise<{ username: string; password: string } | null>
  /** Fetches a workspace's *current* standing access code (2026-09-01 WiFi-style redesign, at
   * Marco's explicit request after losing every device's cached admin credential at once with
   * no way back in) - admin-only, does NOT change the code, just displays/re-displays it
   * (`InviteBandView.tsx`). Unlike the old per-person invite this replaces, the code never
   * expires on its own and isn't tied to any one person - see `RosterMemberSchema`'s doc
   * comment in shared-types for the full design. */
  getAccessCode: (workspaceId: string) => Promise<{ code: string } | null>
  /** Rotates a workspace's standing access code to a fresh one (e.g. "the code leaked") -
   * admin-only, immediately invalidates the old code for anyone who only knew that one. */
  rotateAccessCode: (workspaceId: string) => Promise<{ code: string } | null>
  /** Every band the currently-configured Host hosts, with no code needed at all - the
   * WiFi "which networks are in range" step, `JoinBandView.tsx`'s first screen. */
  listWorkspaces: () => Promise<WorkspaceSummary[] | null>
  /** Which workspace (if any) this specific Host's local hardware - plugin sync,
   * Discovery Mode's MIDI watcher - currently serves. `null` on a fetch failure; a resolved
   * `activeWorkspaceId: null` is a valid answer (nothing activated on that box yet). */
  fetchActiveWorkspaceHardware: () => Promise<{ activeWorkspaceId: string | null } | null>
  /** This box's own address/name (`GET /host/info`) - `null` on a fetch failure, same
   * "collapse not-configured and unreachable into one null" shape as every other fetch* action
   * here (useHostUrlStatus.ts is what turns that into a displayed reachability state). */
  fetchHostInfo: () => Promise<HostInfo | null>
  /** The admins (id + name) of the band this Host is currently serving, with no band code
   * (`GET /host/active-workspace/admins`) - what lets the hardware-switch wizard show whose PIN
   * closes that band. `null` on any failure, including nothing being active; the caller falls
   * back to the code-gated roster. Silent (no alert): a failure just means "ask for the code". */
  fetchActiveWorkspaceAdmins: () => Promise<ActiveWorkspaceAdmins['admins'] | null>
  /** `POST /workspaces/:id/verify-admin-pin` - stateless "is this roster admin + PIN valid for
   * that workspace" (own PIN or the band code's last 4 digits). Lets the hardware-switch wizard
   * reject a wrong PIN at the step it was typed. Alerts on failure, like the other actions here. */
  verifyAdminPin: (workspaceId: string, profileId: string, pin: string) => Promise<boolean>
  /** Switches this Host's hardware to serve `workspaceId` (one box, one band at a time -
   * SwitchHostBandWizard.tsx). `opening` is an admin of that workspace; `closing` is an admin of
   * the band currently active on the box, only needed (and only sent) when switching away from
   * one - proof the caller may interrupt whatever's actually live. Both are verified server-side
   * (index.ts's `verifyAdminPin`), not device credentials. */
  activateWorkspaceHardware: (workspaceId: string, opening: AdminPinProof, closing?: AdminPinProof) => Promise<boolean>
  /** Second step of the self-service join (2026-09-01 redesign) - resolves one workspace's
   * roster (names/roles only, no credentials) using its standing code, for JoinBandView.tsx to
   * render a "who are you" picker. `isAdmin` per member (2026-09-02 second follow-up) tells the
   * picker whether tapping that name needs a code prompt at all - a non-admin entry has no
   * password concept whatsoever anymore, see `RosterMemberSchema`'s doc comment in shared-types. */
  fetchRoster: (workspaceId: string, code: string) => Promise<WorkspaceRoster | null>
  /** Third and final step - the device has picked which roster entry is theirs. For a non-admin
   * target, `code` is ignored entirely and this always succeeds, silently (re)issuing a working
   * account. For an admin target, `code` must be either that admin's own self-assigned 4-digit
   * PIN or the universal recovery code (the workspace access code's own last 4 digits, which
   * always works for any admin here) - see `RosterMemberSchema`'s doc comment for the full
   * reasoning. Adds or updates the workspace locally and activates it on success. */
  joinAsMember: (
    workspaceId: string,
    workspaceName: string,
    code: string,
    profileId: string,
    password?: string,
  ) => Promise<Workspace | null>
  /** Re-authenticates this already-connected device as a *different* roster member within the
   * *same* already-joined workspace (2026-09-02 follow-up, at Marco's explicit request -
   * replaces the removed `ProfileSwitcher.tsx`, which let any device silently display as anyone
   * with zero credential check; switching bands/profiles now lives in BandManagementView.tsx's
   * "Band" tab). Proves the calling device already holds some valid account for this workspace
   * (its own current credentials) rather than the workspace's shared code - same trust level,
   * same outcomes as `joinAsMember` (non-admin: always succeeds, `password` ignored; admin:
   * own PIN or the universal recovery code). Updates this workspace's stored
   * credentials/isAdmin on success; the caller is responsible for updating
   * `useActiveProfileStore`'s own "who am I displaying as" pointer afterward. */
  /** `silent`: no error dialogs - for the background check of this device's own admin rights (#978). */
  activateProfile: (workspaceId: string, profileId: string, password?: string, options?: { silent?: boolean }) => Promise<Workspace | null>
}

/**
 * Which workspace (band) is active on this device. Data isolation itself lives in
 * workspaceDb.ts (separate PouchDB databases per workspace) - this store only tracks
 * the selection and credentials, persisted so each tablet remembers its last-used band and
 * doesn't have to be told its password again.
 *
 * Per-person-accounts follow-up: every roster member has their own account now, not a
 * shared one - `Workspace.username`/`ownProfileId` track *this device's* specific account.
 * `isAdmin` decides which UI is offered; the database itself is what actually enforces admin-only
 * writes (`_design/roster`'s role-based validator, node-host's `verifyAdmin`).
 *
 * Starts with zero known workspaces (see #21's onboarding rework) - a brand-new device out of
 * the box, or fresh from a Host it's never talked to, genuinely knows nothing yet;
 * `JoinBandView.tsx` is what it sees first, offering both "join" and "start a new band" equally.
 */
let nameChangesHandle: LocalChangesHandle<{ code: string; name: string }> | null = null

/** What to do when a deliberate server action has no server to go to. The native app (#348)
 * pairs with a host; the browser always knows the address it was loaded from. */
function noServerMessage(): string {
  return pairsWithHost()
    ? i18n.t('band:err.notPaired')
    : i18n.t('band:err.noServer')
}

/**
 * `POST /workspaces` with proof (#364): after the first band, the Host only founds a band
 * for an admin of a band on it (or a request from the host machine itself) - this sends an
 * admin login this device already has. `null` = not provisioned (already told the user).
 */
async function provisionWithProof(
  base: string,
  body: { workspaceId: string; founderId: string; workspaceName: string; deviceId: string; accessCode?: string },
  known: Workspace[],
): Promise<{ username: string; password: string } | null> {
  const dialogs = useDialogStore.getState()
  // The admin logins this device has belong to its Host (one per device, #84) - never hand
  // them to another host typed in by hand when connecting a solo band there (#396 review).
  const sameServer = base.replace(/\/+$/, '') === (getHostUrl() ?? '').replace(/\/+$/, '')
  const admin = sameServer ? known.find((w) => w.isAdmin && w.username && w.password) : undefined
  const proof = admin ? { adminUsername: admin.username!, adminPassword: admin.password! } : {}
  const response = await hostFetch(`${base}/workspaces`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...body, ...proof }),
  })
  if (response.ok) return (await response.json()) as { username: string; password: string }
  const error = (await response.json().catch(() => ({}))) as { code?: string }
  if (response.status === 409 && error.code === 'deleted') {
    void dialogs.alert(i18n.t('band:err.bandDeleted'))
    return null
  }
  if (response.status === 403 && error.code === 'admin-required') {
    void dialogs.alert(
      i18n.t('band:err.adminFounds'),
      { title: i18n.t('band:err.foundTitle') },
    )
    return null
  }
  throw new Error(`HTTP ${response.status}`)
}

export const useWorkspaceStore = create<WorkspaceState>()(
  persist(
    (set, get) => ({
      workspaces: [],
      activeWorkspaceId: '',
      setActiveWorkspace: (id) => set({ activeWorkspaceId: id }),
      setLocalAdminFlag: (workspaceId, isAdmin) => {
        set({ workspaces: get().workspaces.map((w) => (w.id === workspaceId ? { ...w, isAdmin } : w)) })
      },
      // See the Tier-A local-only-founding follow-up: `docs/02`'s Stufe 1 promises this works
      // with zero hardware, so when no Host is configured at all, this founds the band
      // entirely locally instead of refusing - same Workspace shape, `username`/`password`
      // just stay unset (App.tsx's startSync guard already no-ops correctly on that). The
      // workspace/founder ids are decided right here either way, so `connectWorkspace` below can
      // provision this exact workspace against a real host later without anything changing.
      // A host that *is* configured but unreachable still fails loudly, on purpose - silently
      // downgrading to local-only there would hide a real connectivity problem.
      addWorkspace: async (name) => {
        const id = randomId()
        const founderId = randomId()
        const base = getHostUrl()

        if (!base) {
          const workspace: Workspace = { id, name, ownProfileId: founderId, isAdmin: true }
          set({ workspaces: [...get().workspaces, workspace], activeWorkspaceId: workspace.id })
          return workspace
        }

        let credentials: { username: string; password: string }
        try {
          const provisioned = await provisionWithProof(base, { workspaceId: id, founderId, workspaceName: name, deviceId: getDeviceId() }, get().workspaces)
          if (!provisioned) return null
          credentials = provisioned
        } catch (err) {
          console.error('Failed to provision workspace', err)
          void useDialogStore.getState().alert(i18n.t('band:err.provisionOffline'))
          return null
        }

        // The creating device becomes this workspace's first admin (see #56) with its own
        // personal account - `ownProfileId` is the same id RosterSetupView.tsx's first-ever
        // profile reuses, so that roster doc and this account line up without a round trip.
        const workspace: Workspace = {
          id,
          name,
          password: credentials.password,
          username: credentials.username,
          ownProfileId: founderId,
          isAdmin: true,
        }
        set({ workspaces: [...get().workspaces, workspace], activeWorkspaceId: workspace.id })
        return workspace
      },
      addRestoredWorkspace: (id, name) => {
        const workspace: Workspace = { id, name, isAdmin: true, restored: true }
        set({ workspaces: [...get().workspaces.filter((w) => w.id !== id), workspace], activeWorkspaceId: id })
      },
      connectRestoredWorkspace: async (workspaceId, serverUrl, founderId, accessCode) => {
        const workspace = get().workspaces.find((w) => w.id === workspaceId)
        if (!workspace?.restored || workspace.username) return false
        try {
          const credentials = await provisionWithProof(
            serverUrl,
            { workspaceId, founderId, workspaceName: workspace.name, deviceId: getDeviceId(), ...(accessCode ? { accessCode } : {}) },
            get().workspaces,
          )
          if (!credentials) return false
          set({
            workspaces: get().workspaces.map((w) => {
              if (w.id !== workspaceId) return w
              return { ...w, username: credentials.username, password: credentials.password }
            }),
          })
          return true
        } catch (err) {
          console.error('Failed to found restored workspace on host', err)
          void useDialogStore.getState().alert(i18n.t('band:err.connectFailed'))
          return false
        }
      },
      finishRestoredWorkspace: (workspaceId) => {
        set({
          workspaces: get().workspaces.map((w) => {
            if (w.id !== workspaceId) return w
            const done: Workspace = { ...w }
            delete done.restored
            return done
          }),
        })
      },
      moveRestoredWorkspace: (fromId, toId) => {
        set({
          workspaces: get().workspaces.map((w) => (w.id === fromId ? { ...w, id: toId } : w)),
          activeWorkspaceId: get().activeWorkspaceId === fromId ? toId : get().activeWorkspaceId,
        })
      },
      connectWorkspace: async (workspaceId, serverUrl) => {
        const workspace = get().workspaces.find((w) => w.id === workspaceId)
        if (!workspace || !workspace.ownProfileId) return false

        try {
          const credentials = await provisionWithProof(
            serverUrl,
            { workspaceId, founderId: workspace.ownProfileId, workspaceName: workspace.name, deviceId: getDeviceId() },
            get().workspaces,
          )
          if (!credentials) return false

          set({
            workspaces: get().workspaces.map((w) =>
              w.id === workspaceId ? { ...w, password: credentials.password, username: credentials.username } : w,
            ),
          })
          return true
        } catch (err) {
          console.error('Failed to connect workspace to server', err)
          void useDialogStore.getState().alert(i18n.t('band:err.connectFailed'))
          return false
        }
      },
      // Admin-only in the UI (BandManagementView.tsx checks isAdmin before offering this) and
      // admin-verified server-side too (node-host's DELETE /workspaces/:id). Irreversible:
      // the Host destroys the workspace's database and every member's personal
      // account (workspaceProvisioning.ts's deprovisionWorkspace) - any other device that
      // already joined only discovers it's gone the next time its own sync fails, there's no
      // mechanism to notify them. A local-only workspace (Tier-A follow-up) has no server-side
      // counterpart to tear down yet, so this just drops it locally - this is what
      // RosterSetupView.tsx's "Neu anfangen" escape hatch relies on for a solo-founded band.
      deleteWorkspace: async (id) => {
        const workspace = get().workspaces.find((w) => w.id === id)
        if (!workspace?.isAdmin) return false

        if (workspace.username) {
          const base = getHostUrl()
          if (!base || !workspace.password) return false

          try {
            const response = await hostFetch(`${base}/workspaces/${encodeURIComponent(id)}`, {
              method: 'DELETE',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ adminUsername: workspace.username, adminPassword: workspace.password }),
            })
            if (!response.ok) throw new Error(`HTTP ${response.status}`)
          } catch (err) {
            console.error('Failed to delete workspace', err)
            void useDialogStore.getState().alert(i18n.t('band:err.deleteFailed'))
            return false
          }
        }

        const remainingWorkspaces = get().workspaces.filter((w) => w.id !== id)
        set({
          workspaces: remainingWorkspaces,
          activeWorkspaceId: get().activeWorkspaceId === id ? (remainingWorkspaces[0]?.id ?? '') : get().activeWorkspaceId,
        })
        return true
      },
      setMasterMode: async (id, masterMode) => {
        const workspace = get().workspaces.find((w) => w.id === id)
        const base = getHostUrl()
        if (!workspace?.isAdmin || !workspace.username || !workspace.password || !base) return false
        try {
          const response = await hostFetch(`${base}/workspaces/${encodeURIComponent(id)}/master-mode`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ adminUsername: workspace.username, adminPassword: workspace.password, masterMode }),
          })
          if (!response.ok) throw new Error(`HTTP ${response.status}`)
        } catch (err) {
          console.error('Failed to set master mode', err)
          void useDialogStore.getState().alert(i18n.t('band:err.settingFailed'))
          return false
        }
        set({ workspaces: get().workspaces.map((w) => (w.id === id ? { ...w, masterMode } : w)) })
        return true
      },
      renameWorkspace: async (id, name) => {
        const workspace = get().workspaces.find((w) => w.id === id)
        if (!workspace) return false

        if (!workspace.username) {
          set({ workspaces: get().workspaces.map((w) => (w.id === id ? { ...w, name } : w)) })
          return true
        }

        if (!workspace.isAdmin || !workspace.password) return false

        const base = getHostUrl()
        if (!base) return false

        try {
          const response = await hostFetch(`${base}/workspaces/${encodeURIComponent(id)}/name`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ adminUsername: workspace.username, adminPassword: workspace.password, name }),
          })
          if (!response.ok) {
            if (response.status === 403) {
              void useDialogStore.getState().alert(i18n.t('band:err.noLongerAdmin'))
            } else {
              throw new Error(`HTTP ${response.status}`)
            }
            return false
          }
        } catch (err) {
          console.error('Failed to rename workspace', err)
          void useDialogStore.getState().alert(i18n.t('band:err.renameFailed'))
          return false
        }

        set({ workspaces: get().workspaces.map((w) => (w.id === id ? { ...w, name } : w)) })
        return true
      },
      initNameSync: async (workspaceId) => {
        nameChangesHandle?.cancel()
        nameChangesHandle = null
        if (!workspaceId) return

        // Name and master mode (#85) both live on the access doc.
        const apply = (doc: { name: string; masterMode?: 'device' | 'account' }) =>
          set({
            workspaces: get().workspaces.map((w) =>
              w.id === workspaceId && (w.name !== doc.name || w.masterMode !== doc.masterMode) ? { ...w, name: doc.name, masterMode: doc.masterMode } : w,
            ),
          })
        const doc = await getWorkspaceAccessDoc(workspaceId)
        if (doc) apply(doc)

        nameChangesHandle = watchWorkspaceAccessDoc(workspaceId, apply)
      },
      removeWorkspaceLocally: async (id) => {
        const remainingWorkspaces = get().workspaces.filter((w) => w.id !== id)
        set({
          workspaces: remainingWorkspaces,
          activeWorkspaceId: get().activeWorkspaceId === id ? (remainingWorkspaces[0]?.id ?? '') : get().activeWorkspaceId,
        })
        await destroyLocalWorkspaceDb(id)
      },
      // The "Passwort direkt eingeben" fallback in JoinBandView.tsx - for a workspace this
      // device doesn't know about locally yet, so unlike a plain update this has to be able to
      // add a brand-new entry too. Needs a username now (per-person-accounts follow-up - there's
      // no longer one fixed, derivable username per workspace) and a self-declared `isAdmin`
      // (nothing here verifies it - a wrong guess only mis-shows UI, the database enforces the real
      // thing). `name` falls back to the raw id since there's nowhere to look up a real display
      // name for this path (unlike listWorkspaces/joinAsMember, which get one from the server).
      joinWithPassword: (id, username, password, isAdmin) => {
        const existing = get().workspaces.find((w) => w.id === id)
        const workspace: Workspace = existing
          ? { ...existing, password: password, username, isAdmin }
          : { id, name: id, password: password, username, isAdmin }
        set({
          workspaces: existing
            ? get().workspaces.map((w) => (w.id === id ? workspace : w))
            : [...get().workspaces, workspace],
          activeWorkspaceId: id,
        })
      },
      // Provisions one new roster member's personal account (see per-person-accounts
      // follow-up). Does NOT write the `profiles:<profileId>` roster doc itself - the caller
      // (BandManagementView.tsx) does that via its own already-admin sync connection right
      // after this resolves, same as any other roster edit.
      createMember: async (workspaceId, options) => {
        const base = getHostUrl()
        const workspace = get().workspaces.find((w) => w.id === workspaceId)
        if (!base || !workspace?.isAdmin || !workspace.password || !workspace.username) {
          return null
        }

        try {
          const response = await hostFetch(`${base}/workspaces/${encodeURIComponent(workspaceId)}/members`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              adminUsername: workspace.username,
              adminPassword: workspace.password,
              profileId: options.profileId,
              password: options.password,
              isAdmin: options.isAdmin,
            }),
          })
          if (!response.ok) {
            if (response.status === 403) {
              void useDialogStore.getState().alert(i18n.t('band:err.noLongerAdmin'))
            } else {
              throw new Error(`HTTP ${response.status}`)
            }
            return null
          }
          return (await response.json()) as { username: string; password: string }
        } catch (err) {
          console.error('Failed to create member', err)
          void useDialogStore.getState().alert(i18n.t('band:err.memberCreateFailed'))
          return null
        }
      },
      // Grants or revokes admin for an already-provisioned member. The host rejects a revoke
      // that would leave zero admins (see node-host's countOtherAdmins) - that specific
      // failure gets its own message, everything else falls back to a generic one.
      setMemberAdmin: async (workspaceId, profileId, isAdmin) => {
        const base = getHostUrl()
        const workspace = get().workspaces.find((w) => w.id === workspaceId)
        if (!base || !workspace?.isAdmin || !workspace.password || !workspace.username) {
          return false
        }

        try {
          const response = await hostFetch(`${base}/workspaces/${encodeURIComponent(workspaceId)}/members/${encodeURIComponent(profileId)}/admin`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ adminUsername: workspace.username, adminPassword: workspace.password, isAdmin }),
          })
          if (!response.ok) {
            if (response.status === 400) {
              void useDialogStore.getState().alert(i18n.t('band:err.lastAdmin'))
            } else if (response.status === 403) {
              void useDialogStore.getState().alert(i18n.t('band:err.noLongerAdmin'))
            } else {
              throw new Error(`HTTP ${response.status}`)
            }
            return false
          }
          return true
        } catch (err) {
          console.error('Failed to change admin status', err)
          void useDialogStore.getState().alert(i18n.t('band:err.adminChangeFailed'))
          return false
        }
      },
      // Deprovisions one member's personal account. Same last-admin rejection as
      // setMemberAdmin above. The roster doc itself is removed separately by the caller.
      removeMember: async (workspaceId, profileId) => {
        const base = getHostUrl()
        const workspace = get().workspaces.find((w) => w.id === workspaceId)
        if (!base || !workspace?.isAdmin || !workspace.password || !workspace.username) {
          return false
        }

        try {
          const response = await hostFetch(`${base}/workspaces/${encodeURIComponent(workspaceId)}/members/${encodeURIComponent(profileId)}`, {
            method: 'DELETE',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ adminUsername: workspace.username, adminPassword: workspace.password }),
          })
          if (!response.ok) {
            if (response.status === 400) {
              void useDialogStore.getState().alert(i18n.t('band:err.lastAdmin'))
            } else if (response.status === 403) {
              void useDialogStore.getState().alert(i18n.t('band:err.noLongerAdmin'))
            } else {
              throw new Error(`HTTP ${response.status}`)
            }
            return false
          }
          return true
        } catch (err) {
          console.error('Failed to remove member', err)
          void useDialogStore.getState().alert(i18n.t('band:err.memberRemoveFailed'))
          return false
        }
      },
      resetMemberPassword: async (workspaceId, profileId) => {
        const base = getHostUrl()
        const workspace = get().workspaces.find((w) => w.id === workspaceId)
        if (!base || !workspace?.isAdmin || !workspace.password || !workspace.username) {
          return null
        }

        try {
          const response = await hostFetch(
            `${base}/workspaces/${encodeURIComponent(workspaceId)}/members/${encodeURIComponent(profileId)}/reset-password`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ adminUsername: workspace.username, adminPassword: workspace.password }),
            },
          )
          if (!response.ok) {
            if (response.status === 403) {
              void useDialogStore.getState().alert(i18n.t('band:err.noLongerAdmin'))
            } else if (response.status === 400) {
              void useDialogStore.getState().alert(i18n.t('band:err.onlyAdminCode'))
            } else {
              throw new Error(`HTTP ${response.status}`)
            }
            return null
          }
          return (await response.json()) as { username: string; password: string }
        } catch (err) {
          console.error('Failed to reset member password', err)
          void useDialogStore.getState().alert(i18n.t('band:err.resetFailed'))
          return null
        }
      },
      setOwnPin: async (workspaceId, profileId, newPin) => {
        const base = getHostUrl()
        const workspace = get().workspaces.find((w) => w.id === workspaceId)
        if (!base || !workspace?.password || !workspace.username) {
          return null
        }

        let response: Response
        try {
          response = await hostFetch(`${base}/workspaces/${encodeURIComponent(workspaceId)}/members/${encodeURIComponent(profileId)}/set-pin`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              callerUsername: workspace.username,
              callerPassword: workspace.password,
              newPin,
              deviceId: getDeviceId(),
            }),
          })
        } catch (err) {
          console.error('Failed to reach Host to set PIN', err)
          void useDialogStore
            .getState()
            .alert(i18n.t('band:err.offline'))
          return null
        }

        if (!response.ok) {
          if (response.status === 403) {
            void useDialogStore.getState().alert(i18n.t('band:err.wrongCurrent'))
          } else if (response.status === 400) {
            void useDialogStore.getState().alert(i18n.t('band:err.pinDigits'))
          } else {
            console.error('Failed to set PIN', new Error(`HTTP ${response.status}`))
            void useDialogStore.getState().alert(i18n.t('band:err.pinServer'))
          }
          return null
        }

        try {
          const resolved = (await response.json()) as { username: string; password: string; isAdmin: boolean }
          const updated: Workspace = { ...workspace, password: resolved.password, username: resolved.username, isAdmin: resolved.isAdmin }
          set({ workspaces: get().workspaces.map((w) => (w.id === workspaceId ? updated : w)) })
          return { username: resolved.username, password: resolved.password }
        } catch (err) {
          console.error('Failed to parse set-pin response', err)
          void useDialogStore.getState().alert(i18n.t('band:err.pinParse'))
          return null
        }
      },
      getAccessCode: async (workspaceId) => {
        const base = getHostUrl()
        const workspace = get().workspaces.find((w) => w.id === workspaceId)
        if (!base || !workspace?.isAdmin || !workspace.password || !workspace.username) {
          return null
        }

        try {
          const response = await hostFetch(`${base}/workspaces/${encodeURIComponent(workspaceId)}/access-code`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ adminUsername: workspace.username, adminPassword: workspace.password }),
          })
          if (!response.ok) throw new Error(`HTTP ${response.status}`)
          return (await response.json()) as { code: string }
        } catch (err) {
          console.error('Failed to fetch access code', err)
          return null
        }
      },
      rotateAccessCode: async (workspaceId) => {
        const base = getHostUrl()
        const workspace = get().workspaces.find((w) => w.id === workspaceId)
        if (!base || !workspace?.isAdmin || !workspace.password || !workspace.username) {
          return null
        }

        try {
          const response = await hostFetch(`${base}/workspaces/${encodeURIComponent(workspaceId)}/access-code/rotate`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ adminUsername: workspace.username, adminPassword: workspace.password }),
          })
          if (!response.ok) throw new Error(`HTTP ${response.status}`)
          return (await response.json()) as { code: string }
        } catch (err) {
          console.error('Failed to rotate access code', err)
          void useDialogStore.getState().alert(i18n.t('band:err.codeFailed'))
          return null
        }
      },
      // Public, no auth (2026-09-01 WiFi-style redesign) - the "which networks are in range"
      // step. Doesn't touch local state at all; JoinBandView.tsx just renders the result.
      listWorkspaces: async () => {
        const base = getHostUrl()
        // A background load (band list, join screen, "Aktive Band") - no pop-up without a host:
        // the screens say themselves that pairing is missing.
        if (!base) return null

        let response: Response
        try {
              response = await hostFetch(`${base}/workspaces`)
        } catch (err) {
          console.error('Failed to reach Host for workspace list', err)
          void useDialogStore
            .getState()
            .alert(i18n.t('band:err.offline'))
          return null
        }

        if (!response.ok) {
          console.error('Failed to list workspaces', new Error(`HTTP ${response.status}`))
          void useDialogStore.getState().alert(i18n.t('band:err.listServer'))
          return null
        }

        try {
          return (await response.json()) as WorkspaceSummary[]
        } catch (err) {
          console.error('Failed to parse workspace list', err)
          void useDialogStore.getState().alert(i18n.t('band:err.listParse'))
          return null
        }
      },
      fetchActiveWorkspaceHardware: async () => {
        const base = getHostUrl()
        if (!base) return null

        try {
          const response = await hostFetch(`${base}/host/active-workspace`)
          if (!response.ok) throw new Error(`HTTP ${response.status}`)
          return (await response.json()) as { activeWorkspaceId: string | null }
        } catch (err) {
          console.error('Failed to fetch active workspace hardware status', err)
          return null
        }
      },
      fetchHostInfo: async () => {
        const base = getHostUrl()
        if (!base) return null

        try {
          const response = await hostFetch(`${base}/host/info`)
          if (!response.ok) throw new Error(`HTTP ${response.status}`)
          return (await response.json()) as HostInfo
        } catch (err) {
          console.error('Failed to fetch server info', err)
          return null
        }
      },
      fetchActiveWorkspaceAdmins: async () => {
        const base = getHostUrl()
        if (!base) return null

        try {
          const response = await hostFetch(`${base}/host/active-workspace/admins`)
          if (!response.ok) return null
          return ((await response.json()) as ActiveWorkspaceAdmins).admins
        } catch (err) {
          console.error('Failed to fetch active workspace admins', err)
          return null
        }
      },
      verifyAdminPin: async (workspaceId, profileId, pin) => {
        const base = getHostUrl()
        if (!base) return false

        try {
          const response = await hostFetch(`${base}/workspaces/${encodeURIComponent(workspaceId)}/verify-admin-pin`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ profileId, pin }),
          })
          if (response.ok) return true
          if (response.status === 403) {
            void useDialogStore.getState().alert(i18n.t('band:err.wrongPin'))
          } else if (response.status === 429) {
            void useDialogStore.getState().alert(pinLockoutMessage(response))
          } else {
            void useDialogStore.getState().alert(i18n.t('band:err.pinCheckServer'))
          }
          return false
        } catch (err) {
          console.error('Failed to verify admin PIN', err)
          void useDialogStore.getState().alert(i18n.t('band:err.pinCheckOffline'))
          return false
        }
      },
      activateWorkspaceHardware: async (workspaceId, opening, closing) => {
        const base = getHostUrl()
        if (!base) return false

        try {
          const response = await hostFetch(`${base}/workspaces/${encodeURIComponent(workspaceId)}/activate-hardware`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ opening, closing }),
          })
          if (!response.ok) {
            const refusal = await capabilityRefusal(response)
            // The host's own reasons (#1116): a gig is running, or its owner has not allowed bands to take the hardware.
            const hostRefusal = await hostRefusalText(response, 'hardware.')
            if (refusal) {
              void useDialogStore.getState().alert(refusal)
            } else if (hostRefusal) {
              void useDialogStore.getState().alert(hostRefusal)
            } else if (response.status === 403) {
              void useDialogStore.getState().alert(i18n.t('band:err.proofRejected'))
            } else if (response.status === 429) {
              void useDialogStore.getState().alert(pinLockoutMessage(response))
            } else {
              void useDialogStore.getState().alert(i18n.t('band:err.switchFailedAny'))
            }
            return false
          }
          return true
        } catch (err) {
          console.error('Failed to activate workspace hardware', err)
          void useDialogStore.getState().alert(i18n.t('band:err.switchOffline'))
          return false
        }
      },
      fetchRoster: async (workspaceId, code) => {
        const base = getHostUrl()
        if (!base) {
          void useDialogStore.getState().alert(noServerMessage())
          return null
        }

        // Split from the HTTP-status branch below on purpose (see the 2026-08-31 tablet
        // debugging session): a thrown fetch (network down, cert not trusted on this device,
        // CORS block, ...) and a real wrong-code response from the host are different
        // problems with different fixes - collapsing them into one message sent a real network
        // issue down a completely wrong debugging path.
        let response: Response
        try {
          response = await hostFetch(`${base}/workspaces/${encodeURIComponent(workspaceId)}/roster`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ code }),
          })
        } catch (err) {
          console.error('Failed to reach Host for roster', err)
          void useDialogStore
            .getState()
            .alert(i18n.t('band:err.offline'))
          return null
        }

        if (!response.ok) {
          if (response.status === 403) {
            void useDialogStore.getState().alert(i18n.t('band:err.wrongCode'))
          } else {
            console.error('Failed to fetch roster', new Error(`HTTP ${response.status}`))
            void useDialogStore.getState().alert(i18n.t('band:err.joinServer'))
          }
          return null
        }

        try {
          return (await response.json()) as WorkspaceRoster
        } catch (err) {
          console.error('Failed to parse roster response', err)
          void useDialogStore.getState().alert(i18n.t('band:err.joinParse'))
          return null
        }
      },
      joinAsMember: async (workspaceId, workspaceName, code, profileId, password) => {
        const base = getHostUrl()
        if (!base) {
          void useDialogStore.getState().alert(noServerMessage())
          return null
        }

        let response: Response
        try {
          response = await hostFetch(`${base}/workspaces/${encodeURIComponent(workspaceId)}/join/${encodeURIComponent(profileId)}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ code, password, deviceId: getDeviceId() }),
          })
        } catch (err) {
          console.error('Failed to reach Host to join', err)
          void useDialogStore
            .getState()
            .alert(i18n.t('band:err.offline'))
          return null
        }

        if (!response.ok) {
          if (response.status === 403) {
            void useDialogStore.getState().alert(i18n.t('band:err.wrongCodeOrPassword'))
          } else if (response.status === 404) {
            void useDialogStore.getState().alert(i18n.t('band:err.unknownMember'))
          } else {
            console.error('Failed to join as member', new Error(`HTTP ${response.status}`))
            void useDialogStore.getState().alert(i18n.t('band:err.joinServer'))
          }
          return null
        }

        try {
          const resolved = (await response.json()) as { username: string; password: string; isAdmin: boolean }

          const existing = get().workspaces.find((w) => w.id === workspaceId)
          const workspace: Workspace = existing
            ? { ...existing, password: resolved.password, username: resolved.username, isAdmin: resolved.isAdmin }
            : {
                id: workspaceId,
                name: workspaceName,
                password: resolved.password,
                username: resolved.username,
                isAdmin: resolved.isAdmin,
              }
          set({
            workspaces: existing
              ? get().workspaces.map((w) => (w.id === workspaceId ? workspace : w))
              : [...get().workspaces, workspace],
            activeWorkspaceId: workspaceId,
          })
          return workspace
        } catch (err) {
          console.error('Failed to parse join response', err)
          void useDialogStore.getState().alert(i18n.t('band:err.joinParse'))
          return null
        }
      },
      activateProfile: async (workspaceId, profileId, password, options) => {
        const alert = (message: string) => {
          if (!options?.silent) void useDialogStore.getState().alert(message)
        }
        const base = getHostUrl()
        const workspace = get().workspaces.find((w) => w.id === workspaceId)
        if (!base || !workspace?.username || !workspace.password) {
          return null
        }

        let response: Response
        try {
          response = await hostFetch(`${base}/workspaces/${encodeURIComponent(workspaceId)}/members/${encodeURIComponent(profileId)}/activate`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              callerUsername: workspace.username,
              callerPassword: workspace.password,
              password,
              deviceId: getDeviceId(),
            }),
          })
        } catch (err) {
          console.error('Failed to reach Host to activate profile', err)
          alert(i18n.t('band:err.offline'))
          return null
        }

        if (!response.ok) {
          if (response.status === 403) {
            alert(i18n.t('band:err.wrongPassword'))
          } else if (response.status === 404) {
            alert(i18n.t('band:err.unknownMember'))
          } else {
            console.error('Failed to activate profile', new Error(`HTTP ${response.status}`))
            alert(i18n.t('band:err.switchServer'))
          }
          return null
        }

        try {
          const resolved = (await response.json()) as { username: string; password: string; isAdmin: boolean }
          const updated: Workspace = {
            ...workspace,
            password: resolved.password,
            username: resolved.username,
            isAdmin: resolved.isAdmin,
          }
          set({ workspaces: get().workspaces.map((w) => (w.id === workspaceId ? updated : w)) })
          return updated
        } catch (err) {
          console.error('Failed to parse activate-profile response', err)
          alert(i18n.t('band:err.switchParse'))
          return null
        }
      },
    }),
    { name: 'stageboard-workspaces', version: 1, storage: createJSONStorage(() => durableStateStorage) },
  ),
)

// For measuring and testing over USB (tools/cdp, tools/host-test): the store the app runs on, like the other `__sb*` hooks.
if (typeof window !== 'undefined') (window as unknown as { __sbWorkspace: typeof useWorkspaceStore }).__sbWorkspace = useWorkspaceStore
