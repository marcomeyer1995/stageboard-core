import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ownHostCandidate } from '../host/localHost'
import { assignHostRole, removeHostRole, setHostCode } from '../lib/bandHosts'
import { useBackupJoin } from '../lib/backupJoin'
import { getDeviceId } from '../lib/deviceId'
import { useNearbyStore } from '../lib/devicesNearby'
import { hostCandidateOf, type HostCandidate } from '../lib/devicesNearbyList'
import { fetchBandHost } from '../lib/fetchBandHost'
import { getHostUrl } from '../lib/hostUrl'
import { useBandSettingsStore } from '../store/useBandSettingsStore'
import { useDialogStore } from '../store/useDialogStore'
import { useMayHostStore } from '../store/useMayHostStore'
import { useShowStateStore } from '../store/useShowStateStore'
import { Badge, Button } from './ui'

/**
 * Primary and backup host on the stage map (host backup, #914, docs/25 §6e, docs/39): shown at a box that can run a host. The admin
 * picks the device from those nearby that offer themselves (#1132) - address, port and certificate come from its announcement, nothing
 * is typed - and the entry is saved with this box in the band settings, so every device has the same list; the device then takes the
 * role by itself. Only where nothing is heard (a browser tab, a network that blocks announcements) the host's address is typed, and the
 * own Host asks the host there who it is. Not changeable while a song plays - a role changing
 * mid-song is what the epoch is there to prevent. A backup needs nothing else from the admin: the
 * primary sees the new entry in the list, notices the host serves no band yet and teaches it (#945). A Headless Host that
 * serves another band takes this one only with its host code (#1082): asked for here when the primary reports it missing.
 */
export function HostRole({ boxId, canEdit, appIds, taken, typing }: {
  boxId: string
  canEdit: boolean
  /** The app devices at this box - each one a possible host if it offers itself. None: any device heard that is on no other box. */
  appIds: readonly string[]
  /** Devices on other boxes of the map - not offered at this one. */
  taken: ReadonlySet<string>
  /** A box that runs a host by its kind: typing the address stays possible when nothing is heard. Other boxes show nothing then. */
  typing: boolean
}) {
  const { t } = useTranslation('hardware')
  const heard = useNearbyStore((state) => state.heard)
  const mayHost = useMayHostStore((state) => state.mayHost)
  const ownId = getDeviceId()
  const [own, setOwn] = useState<HostCandidate | null>(null)
  const ownHere = appIds.includes(ownId)
  useEffect(() => {
    let live = true
    if (ownHere) void ownHostCandidate().then((c) => live && setOwn(c))
    else setOwn(null)
    return () => {
      live = false
    }
  }, [ownHere, mayHost])
  const candidates = useMemo(() => {
    const offered = Object.values(heard).flatMap((h) => {
      const c = hostCandidateOf(h)
      return c ? [{ ...c, name: h.announcement.name }] : []
    })
    const here = appIds.length > 0 ? offered.filter((c) => appIds.includes(c.hostId)) : offered.filter((c) => !taken.has(c.hostId))
    return own ? [{ ...own, name: t('hostRole.thisDevice') }, ...here.filter((c) => c.hostId !== own.hostId)] : here
  }, [heard, appIds, taken, own, t])
  const settings = useBandSettingsStore((state) => state.settings)
  const save = useBandSettingsStore((state) => state.save)
  const promptText = useDialogStore((state) => state.promptText)
  const alert = useDialogStore((state) => state.alert)
  const promptFields = useDialogStore((state) => state.promptFields)
  const playing = useShowStateStore((state) => state.state.playbackStatus === 'playing')

  const mine = settings.hosts?.find((host) => host.equipmentId === boxId)
  const backupJoin = useBackupJoin(mine?.priority === 2)

  async function setRole(role: 'primary' | 'backup') {
    let pick: HostCandidate | undefined = candidates[0]
    if (candidates.length > 1) {
      const answer = await promptFields(
        t(role === 'primary' ? 'hostRole.pickPrimary' : 'hostRole.pickBackup'),
        [{ key: 'host', label: t('hostRole.pickLabel'), type: 'radio', options: candidates.map((c) => ({ value: c.hostId, label: c.name })), defaultValue: candidates[0]!.hostId }],
        t('hostRole.pickSave'),
      )
      pick = candidates.find((c) => c.hostId === answer?.host)
      if (!pick) return
    }
    if (pick) {
      await save({ ...settings, hosts: assignHostRole(settings.hosts, { hostId: pick.hostId, url: pick.url, certFingerprint: pick.certFingerprint, equipmentId: boxId }, role) })
      return
    }
    await typeAddress(role)
  }

  /** Nothing heard: the address, typed - the own Host asks the host there who it is. */
  async function typeAddress(role: 'primary' | 'backup') {
    const address = await promptText(t(role === 'primary' ? 'hostRole.askPrimary' : 'hostRole.askBackup'), {
      label: t('hostRole.address'),
      // The paired host is the natural primary; a backup is another machine, so nothing to suggest.
      defaultValue: role === 'primary' ? (getHostUrl() ?? '') : '',
      submitLabel: t('hostRole.check'),
    })
    if (address === null) return
    const host = await fetchBandHost(address)
    if (!host) {
      await alert(t('hostRole.notReached'), { title: t('hostRole.title') })
      return
    }
    await save({ ...settings, hosts: assignHostRole(settings.hosts, { ...host, equipmentId: boxId }, role) })
  }

  async function enterHostCode() {
    if (!mine) return
    const code = await promptText(t('hostRole.codeTitle'), {
      label: t('hostRole.codeLabel'),
      defaultValue: mine.hostCode ?? '',
      submitLabel: t('hostRole.codeSave'),
    })
    if (code === null) return
    await save({ ...settings, hosts: setHostCode(settings.hosts, mine.hostId, code) })
  }

  async function removeRole() {
    if (mine) await save({ ...settings, hosts: removeHostRole(settings.hosts, mine.hostId) })
  }

  // A tablet that offers no host and holds no role: nothing to show.
  if (!typing && !mine && candidates.length === 0) return null

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-base font-semibold">{t('hostRole.title')}</span>
        {mine ? <Badge tone="accent">{t(mine.priority === 1 ? 'hostRole.primary' : 'hostRole.backup')}</Badge> : <span className="text-base text-ink-muted">{t('hostRole.none')}</span>}
      </div>
      {backupJoin && (
        <div className="flex flex-col items-start gap-2">
          <p className="text-base text-warn">{t(backupJoin === 'code-wrong' ? 'hostRole.codeWrong' : 'hostRole.codeNeeded')}</p>
          {canEdit && <Button onClick={() => void enterHostCode()}>{t('hostRole.codeEnter')}</Button>}
        </div>
      )}
      {canEdit && (
        <div className="flex flex-wrap items-center gap-2">
          <Button disabled={playing} onClick={() => void setRole('primary')}>{t('hostRole.setPrimary')}</Button>
          <Button disabled={playing} onClick={() => void setRole('backup')}>{t('hostRole.setBackup')}</Button>
          {mine && <Button variant="quiet" disabled={playing} onClick={() => void removeRole()}>{t('hostRole.remove')}</Button>}
          {playing && <span className="text-base text-ink-muted">{t('hostRole.locked')}</span>}
        </div>
      )}
    </div>
  )
}
