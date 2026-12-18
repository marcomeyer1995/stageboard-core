import { useEffect, useMemo, useState } from 'react'
import { activeSetup, HEALTH_TIMEOUT_MS, signalFlows, type StageEquipment } from 'shared-types'
import i18n from '../i18n'
import { useAppModeStore } from '../store/useAppModeStore'
import { useDeviceName, useDevicesStore } from '../store/useDevicesStore'
import { useLogicalDevicesStore } from '../store/useLogicalDevicesStore'
import { usePluginsStore } from '../store/usePluginsStore'
import { useShowStateStore } from '../store/useShowStateStore'
import { useStageMapStore } from '../store/useStageMapStore'
import { BUILT_IN_IDS, liveOutputsOf, stageVirtualPorts } from './stageLiveInput'
import { systemStatusEntries, type SystemStatus } from './systemStatus'
import { useHostNow } from './useNow'
import { useStageLive } from './useStageLive'

/** Whether the page is on screen - the live layer asks the devices only then (Marco, 2026-12-16). */
function usePageVisible(): boolean {
  const [visible, setVisible] = useState(() => typeof document === 'undefined' || document.visibilityState !== 'hidden')
  useEffect(() => {
    const update = () => setVisible(document.visibilityState !== 'hidden')
    document.addEventListener('visibilitychange', update)
    return () => document.removeEventListener('visibilitychange', update)
  }, [])
  return visible
}

/**
 * The System status (#1148): the stage map's live layer for the setup the Gig goes by (`activeSetup`), the Master in
 * the Gig and add-ons that drive no device on the map. Asks the devices only while the widget is mounted and the page
 * is visible.
 */
export function useSystemStatus(): SystemStatus {
  const visible = usePageVisible()
  const bandEquipment = useStageMapStore((state) => state.equipment)
  const setups = useStageMapStore((state) => state.setups)
  const active = useStageMapStore((state) => state.active)
  const logicalDevices = useLogicalDevicesStore((state) => state.devices)
  const installed = usePluginsStore((state) => state.installed)
  const health = usePluginsStore((state) => state.health)
  const devices = useDevicesStore((state) => state.devices)
  const mode = useAppModeStore((state) => state.mode)
  const holder = useShowStateStore((state) => state.state.masterHolderId)
  const holderName = useDeviceName(holder)
  const now = useHostNow()

  const setup = useMemo(() => activeSetup({ equipment: bandEquipment, setups, active }) ?? undefined, [bandEquipment, setups, active])
  const onStage = useMemo(() => (setup ? bandEquipment.filter((e) => setup.positions[e.id]) : []), [bandEquipment, setup])
  const virtualPorts = useMemo(() => stageVirtualPorts(logicalDevices), [logicalDevices])
  const flows = useMemo(() => (setup ? signalFlows({ equipment: bandEquipment, setups }, setup.id, virtualPorts) : []), [bandEquipment, setups, setup, virtualPorts])
  const outputs = useMemo(() => liveOutputsOf(logicalDevices, installed), [logicalDevices, installed])
  const live = useStageLive(visible, { equipment: onStage, setup, flows, outputs, builtInIds: BUILT_IN_IDS })

  // Add-ons whose device is on the map speak through the map (driver notes); the others only when they report a fault.
  const addons = useMemo(() => {
    const routed = new Set(flows.map((f) => f.key.slice(f.originEquipmentId.length + 1)))
    const onMap = new Set(outputs.filter((o) => routed.has(o.id)).map((o) => o.pluginId))
    return installed
      .filter((p) => p.enabled && !onMap.has(p.id))
      .map((p) => {
        const entry = health.plugins[p.id]
        return { id: p.id, name: p.name, error: !!entry && entry.status === 'error' && now - entry.lastSeenAt <= HEALTH_TIMEOUT_MS }
      })
  }, [flows, outputs, installed, health, now])

  return useMemo(() => {
    // A linked StageBoard device shows the device's own name, as on the map (#1095).
    const nameOf = (e: StageEquipment) => (e.kind === 'stageboard' && e.deviceId ? (devices.find((d) => d.id === e.deviceId)?.name ?? e.name) : e.name)
    const master = mode === 'gig' ? { holderName: holder ? (holderName ?? i18n.t('widgets:health.otherDevice')) : null } : undefined
    return systemStatusEntries({ live, noSetup: !setup, equipment: onStage, nameOf, master, addons })
  }, [live, setup, onStage, devices, mode, holder, holderName, addons])
}
