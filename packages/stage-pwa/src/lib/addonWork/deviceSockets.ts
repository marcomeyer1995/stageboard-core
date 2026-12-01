import { useEffect } from 'react'
import type { LogicalDevice, ShowControlResult } from 'shared-types'
import i18n from '../../i18n'
import { useAddonRegistry } from '../addonUi/addonRegistry'
import type { Addon } from '../addonUi/builtinAddons'
import type { Translator } from '../clientTranslator'
import { getDeviceId } from '../deviceId'
import { resolveTargetDevice } from '../hardwareRouting'
import { useDeviceTransportConfigStore } from '../../store/useDeviceTransportConfigStore'
import { useLogicalDevicesStore } from '../../store/useLogicalDevicesStore'
import { usePluginsStore } from '../../store/usePluginsStore'
import type { LocalAddonMethods } from './localMethods'
import type { WorkSocket } from './workHost'

/** The connections to network devices this device holds, by Logical Device - what a cue for one of them is sent through. */
const open = new Map<string, WorkSocket>()

/** The connection of a network device held here, or null. */
export function deviceSocketOf(logicalDeviceId: string): WorkSocket | null {
  return open.get(logicalDeviceId) ?? null
}

/** How often an open connection is ticked (`tick`) - the add-on keeps it alive (a Ui24R's `ALIVE` every second). */
const TICK_MS = 1000
/** How long incoming frames are gathered into one `wsIn` call - a desk's first state dump is thousands of lines. */
const GATHER_MS = 20
/** How long until a lost connection is tried again. */
const RETRY_MS = 3000

/**
 * Holds the connections to the network devices routed to this device whose add-on drives them over a WebSocket (manifest `wsDevice`, a Ui24R):
 * StageBoard opens `ws://<host>:<port>/` - the address the band set up for the device on this device, never one the add-on names - hands what comes in
 * to the add-on (`wsIn`), tells it when the connection opens (`connected`) and ticks it every second (`tick`), granting it that one connection for
 * each of those calls. A lost connection is tried again after 3 s. The same as a host does for a device it is routed to (node-host `hostDeviceInputs`).
 */
/** The browser's WebSocket - one function for the life of the app, so the hook's effect does not run again on every render. */
const browserSocket = (url: string): WebSocket => new WebSocket(url)

export function useAddonDeviceSockets(methods: () => Promise<LocalAddonMethods>, createSocket: (url: string) => WebSocket = browserSocket): void {
  const devices = useLogicalDevicesStore((state) => state.devices)
  const configs = useDeviceTransportConfigStore((state) => state.configs)
  const addons = useAddonRegistry((state) => state.addons)
  const installed = usePluginsStore((state) => state.installed)

  useEffect(() => {
    const me = getDeviceId()
    const enabled = addons.filter((addon) => addon.wsDevice && installed.some((plugin) => plugin.id === addon.id && plugin.enabled))
    const mine = devices.flatMap((device) => {
      const addon = device.executionTarget === me ? enabled.find((candidate) => candidate.capabilities.includes(device.capability)) : undefined
      const config = configs.find((c) => c.deviceId === me && c.logicalDeviceId === device.id)
      const host = config?.values.host?.trim()
      const port = Number(config?.values.port)
      return addon && host && Number.isInteger(port) && port > 0 && port < 65536 ? [{ device, addon, url: `ws://${host}:${port}/` }] : []
    })
    if (mine.length === 0) return
    let stopped = false
    const closers: (() => void)[] = []
    for (const { device, addon, url } of mine) closers.push(hold(device, addon, url))
    return () => {
      stopped = true
      for (const close of closers) close()
    }

    function hold(device: LogicalDevice, addon: Addon, url: string): () => void {
      let socket: WebSocket | null = null
      let ticker: ReturnType<typeof setInterval> | null = null
      let retry: ReturnType<typeof setTimeout> | null = null
      const grant: WorkSocket = { send: (text) => (socket?.readyState === WebSocket.OPEN ? (socket.send(text), true) : false) }
      const call = (method: string, body: Record<string, unknown>) => void methods().then((m) => m.call(addon.id, method, { device: device.id, ...body }, { socket: grant }))
      const connect = () => {
        if (stopped) return
        const ws = createSocket(url)
        socket = ws
        let gathered: string[] = []
        let timer: ReturnType<typeof setTimeout> | null = null
        ws.addEventListener('open', () => {
          open.set(device.id, grant)
          call('connected', {})
          ticker = setInterval(() => call('tick', {}), TICK_MS)
        })
        ws.addEventListener('message', (event) => {
          gathered.push(String(event.data))
          timer ??= setTimeout(() => {
            timer = null
            const frames = gathered
            gathered = []
            call('wsIn', { frames })
          }, GATHER_MS)
        })
        ws.addEventListener('close', () => {
          if (open.get(device.id) === grant) open.delete(device.id)
          if (ticker) clearInterval(ticker)
          ticker = null
          if (!stopped) retry = setTimeout(connect, RETRY_MS)
        })
      }
      connect()
      return () => {
        if (retry) clearTimeout(retry)
        if (ticker) clearInterval(ticker)
        if (open.get(device.id) === grant) open.delete(device.id)
        socket?.close()
      }
    }
  }, [devices, configs, addons, installed, methods, createSocket])
}

/**
 * A network device's add-on (manifest `wsDevice`): its cue goes to the add-on's `event` with the device's open connection granted. Not connected here:
 * the cue says so - the connection is held by the device the map routes it to.
 */
export function addonSocketTranslator(capability: string, addonId: string, deviceName: string, methods: () => Promise<LocalAddonMethods>): Translator {
  return async (event) => {
    const logicalDevice = resolveTargetDevice(useLogicalDevicesStore.getState().devices, capability, event.logicalDeviceId)
    const socket = logicalDevice ? deviceSocketOf(logicalDevice.id) : null
    if (!logicalDevice || !socket) return { status: 'error', message: i18n.t('plugins:msg.noConnection', { device: deviceName }) }
    const answer = await (await methods()).call(addonId, 'event', { type: event.type, ...(event.payload ? { payload: event.payload } : {}), device: logicalDevice.id }, { socket })
    return answer.ok ? (answer.body as ShowControlResult) : { status: 'error', message: answer.error.message }
  }
}
