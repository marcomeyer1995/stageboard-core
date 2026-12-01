import { useMemo, useState } from 'react'
import { hostTargetOf } from 'shared-types'
import { useTargetWorld } from '../lib/targetWorld'
import { getDeviceId } from '../lib/deviceId'
import { routeLabel } from '../lib/latencyProfiles'
import { stagePaths, type StagePath, type StagePathState } from '../lib/stagePaths'
import { useActiveProfileStore } from '../store/useActiveProfileStore'
import { useDevicesStore } from '../store/useDevicesStore'
import { useLatencyProfilesStore } from '../store/useLatencyProfilesStore'
import { useLogicalDevicesStore } from '../store/useLogicalDevicesStore'
import { usePresenceStore } from '../store/usePresenceStore'
import { useProfilesStore } from '../store/useProfilesStore'
import { useWorkspaceStore } from '../store/useWorkspaceStore'
import { AlignByEarDialog } from './AlignByEarDialog'
import { BUILT_IN_OUTPUTS } from './BuiltInOutputs'
import { LatencyProfileDialog } from './LatencyProfiles'
import { Button, InfoHint } from './ui'
import { useTranslation } from 'react-i18next'

const STATE_MARK: Record<StagePathState, string> = { measured: '●', manual: '◐', missing: '○' }

/**
 * The paths of one box on the stage map (docs/31 step 1, #867): for each StageBoard app on it - the device itself, the host
 * beside it - its physical paths (its own sound over each route, the outputs it drives), each with exactly one latency
 * correction, its state and who uses it. Shown in the map's panel of the box, never as a list of its own. Align/value at the
 * path: everyone at their own place (this device, devices with their profile), the admin everywhere, without a profile
 * nothing (Marco, 2026-11-05).
 */
export function DevicePaths({ appIds }: { appIds: readonly string[] }) {
  const { t } = useTranslation('hardware')
  const devices = useDevicesStore((state) => state.devices).filter((d) => !d.revoked)
  const logicalDevices = useLogicalDevicesStore((state) => state.devices)
  const profiles = useLatencyProfilesStore((state) => state.profiles)
  const presence = usePresenceStore((state) => state.presence)
  const people = useProfilesStore((state) => state.profiles)
  const workspaceId = useWorkspaceStore((state) => state.activeWorkspaceId)
  const isAdmin = useWorkspaceStore((state) => state.workspaces.find((w) => w.id === state.activeWorkspaceId)?.isAdmin ?? false)
  const myProfileId = useActiveProfileStore((state) => state.byWorkspace[workspaceId] ?? '')
  const [aligning, setAligning] = useState<string | null>(null)
  const [valueFor, setValueFor] = useState<{ id: string; name: string } | null>(null)

  const ownId = getDeviceId()
  const hostApp = hostTargetOf(useTargetWorld())
  const groups = useMemo(
    () =>
      stagePaths({
        devices,
        ownDeviceId: ownId,
        logicalDevices,
        profiles,
        builtIn: new Map(BUILT_IN_OUTPUTS.map((output) => [output.capability, output.label])),
        personAt: (id) => {
          const profileId = presence.devices[id]?.profileId
          return people.find((p) => p.id === profileId)?.name ?? null
        },
        serverName: t('stage.server'),
        hostApp,
      }).filter((group) => appIds.includes(group.deviceId) && group.paths.length > 0),
    [devices, ownId, logicalDevices, profiles, presence, people, t, hostApp, appIds],
  )
  if (groups.length === 0) return null

  const canEdit = (deviceId: string) => myProfileId !== '' && (isAdmin || deviceId === ownId || presence.devices[deviceId]?.profileId === myProfileId)
  const label = (path: StagePath) => (path.kind === 'audio' && path.route ? t('stage.sound', { route: routeLabel(path.route) }) : (path.name ?? ''))
  const users = (path: StagePath) => [path.roles.join(', '), path.person].filter(Boolean).join(' → ')

  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-1">
        <span className="text-base font-semibold">{t('stage.title')}</span>
        <InfoHint label={t('stage.explainLabel')} text={t('stage.explain')} />
      </div>
      {groups.map((group) => (
        <div key={group.deviceId} className="flex flex-col gap-2">
          {groups.length > 1 && <span className="text-base text-ink-muted">{group.name}</span>}
          <ul className="flex flex-col gap-2">
            {group.paths.map((path) => (
              <li key={path.key} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                {/* On a phone the name gets its own line, value and button below (it wrapped word by word). */}
                <span className="flex min-w-0 basis-full items-baseline gap-3 sm:basis-0 sm:flex-1">
                  <span className={`w-5 flex-shrink-0 text-center text-lg ${path.state === 'missing' ? 'text-ink-faint' : 'text-accent'}`} title={t(`stage.state.${path.state}`)}>
                    {STATE_MARK[path.state]}
                  </span>
                  <span className="min-w-0 text-base">
                    {label(path)}
                    {users(path) && <span className="text-ink-muted"> · {users(path)}</span>}
                  </span>
                </span>
                <span className="ml-8 w-16 text-right text-base tabular-nums sm:ml-0">{path.latencyMs === null ? '–' : `${path.latencyMs} ms`}</span>
                {canEdit(group.deviceId) &&
                  (path.kind === 'audio' ? (
                    <Button onClick={() => setAligning(group.deviceId)}>{t('stage.align')}</Button>
                  ) : (
                    <Button onClick={() => setValueFor({ id: group.deviceId, name: group.name })}>{t('stage.value')}</Button>
                  ))}
              </li>
            ))}
          </ul>
        </div>
      ))}
      {aligning && <AlignByEarDialog targetDeviceId={aligning} onClose={() => setAligning(null)} />}
      {valueFor && <LatencyProfileDialog deviceId={valueFor.id} deviceName={valueFor.name} onClose={() => setValueFor(null)} />}
    </div>
  )
}
