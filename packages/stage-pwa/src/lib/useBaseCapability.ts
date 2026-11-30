import { useCallback, useMemo } from 'react'
import i18n from '../i18n'
import { capabilitiesServing, type CapabilityId, type LogicalDevice, type ShowControlEvent, type ShowControlResult } from 'shared-types'
import { useAddonRegistry } from './addonUi/addonRegistry'
import { pluginProviding } from './capabilities'
import { getTranslator, supportsLocalExecution } from './clientTranslator'
import { triggerDeviceControl } from './deviceControlClient'
import { resolveHardwareEngine, type HardwareRoutingEngine } from './hardwareRouting'
import { triggerShowControl } from './showControlClient'
import { useTargetWorld } from './targetWorld'
import { useLogicalDevicesStore } from '../store/useLogicalDevicesStore'
import { usePluginsStore } from '../store/usePluginsStore'
import { useShowStateStore } from '../store/useShowStateStore'
import { useWorkspaceStore } from '../store/useWorkspaceStore'

/** Where a widget's base-capability events go, and how to send one there. */
export interface BaseCapabilityTarget {
  /** The device that does it: one of the base capability itself, or of an add-on that implements it (the CQ-18T for `mixer`). */
  device: LogicalDevice | null
  engine: HardwareRoutingEngine
  send: (event: ShowControlEvent) => Promise<ShowControlResult>
}

/**
 * The one way a widget reaches a capability - a base capability above all (`mixer`, `lighting`; shared-types `baseCapabilities.ts`): it finds the device
 * whose capability serves it - the capability itself, or, for a base capability, a device whose add-on implements it - and sends the event there unchanged, wherever that device
 * runs: on this device (its translator), on another one (the host's relay), or on a host (its plug-in). The device names itself in the event
 * (`logicalDeviceId`), so two desks never mix up. `prefer` picks among several (keep it stable - `useCallback`).
 */
export function useBaseCapability(base: CapabilityId, prefer?: (device: LogicalDevice) => boolean): BaseCapabilityTarget {
  const installed = usePluginsStore((state) => state.installed)
  const addons = useAddonRegistry((state) => state.addons)
  const logicalDevices = useLogicalDevicesStore((state) => state.devices)
  const workspaceId = useWorkspaceStore((state) => state.activeWorkspaceId)
  const deviceId = useShowStateStore((state) => state.deviceId)
  const world = useTargetWorld()

  const serving = useMemo(() => {
    const enabled = new Set(installed.filter((plugin) => plugin.enabled).map((plugin) => plugin.id))
    return capabilitiesServing(base, addons.filter((addon) => enabled.has(addon.id)))
  }, [base, installed, addons])
  // Several devices serve it (two desks): the one the caller prefers - the desk of my mix on the stage map - else the first.
  const device = useMemo(() => {
    const candidates = logicalDevices.filter((d) => serving.includes(d.capability))
    return (prefer ? candidates.find(prefer) : undefined) ?? candidates[0] ?? null
  }, [logicalDevices, serving, prefer])
  const capability = device?.capability ?? base
  const pluginId = pluginProviding(installed, capability)
  const engine = resolveHardwareEngine(device, deviceId, pluginId, supportsLocalExecution(installed, capability), world)

  const send = useCallback(
    async (event: ShowControlEvent): Promise<ShowControlResult> => {
      const addressed: ShowControlEvent = device ? { ...event, logicalDeviceId: device.id } : event
      switch (engine) {
        case 'local-mine':
          return getTranslator(capability)!(addressed)
        case 'local-other':
          return triggerDeviceControl(workspaceId, device!.executionTarget!, capability, addressed)
        case 'plugin':
          return triggerShowControl(pluginId!, addressed)
        case 'none':
          return { status: 'error', message: i18n.t('widgets:w.noDevice') }
      }
    },
    [engine, device, capability, workspaceId, pluginId],
  )
  return { device, engine, send }
}
