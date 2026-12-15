// The desktop app's bridge to the page (#780): the host pairing the Android shell offers, the computer's own host (run when the band's role says
// so, #1132) and the devices nearby (docs/39), over IPC to the main process. The page sees it
// as window.stageboardDesktop (stage-pwa lib/native.ts). Nothing else of Electron or Node reaches the page.
import { contextBridge, ipcRenderer } from 'electron'

contextBridge.exposeInMainWorld('stageboardDesktop', {
  hostTrust: {
    pin: (options: { host: string; fingerprint: string }) => ipcRenderer.invoke('host-trust:pin', options),
    pinned: (options: { host: string }) => ipcRenderer.invoke('host-trust:pinned', options),
    fingerprintOf: (options: { host: string }) => ipcRenderer.invoke('host-trust:fingerprint-of', options),
  },
  discover: (options: { timeoutMs: number }) => ipcRenderer.invoke('host-discovery:discover', options),
  ownHost: () => ipcRenderer.invoke('own-host'),
  hostChanged: (url: string | null) => ipcRenderer.invoke('host-changed', url),
  thisHost: {
    status: () => ipcRenderer.invoke('host:status'),
    set: (on: boolean, hostId?: string) => ipcRenderer.invoke('host:set', on, hostId),
    identity: () => ipcRenderer.invoke('host:identity'),
    onChange: (listener: (status: unknown) => void) => {
      const handler = (_e: unknown, status: unknown) => listener(status)
      ipcRenderer.on('host:status', handler)
      return () => void ipcRenderer.removeListener('host:status', handler)
    },
  },
  network: {
    status: () => ipcRenderer.invoke('network:status'),
    scan: () => ipcRenderer.invoke('network:scan'),
    join: (options: { ssid: string; password: string }) => ipcRenderer.invoke('network:join', options),
    startHotspot: () => ipcRenderer.invoke('network:start-hotspot'),
    stopHotspot: () => ipcRenderer.invoke('network:stop-hotspot'),
    openWifiPanel: () => ipcRenderer.invoke('network:open-wifi-panel'),
  },
  nearby: {
    announce: (own: { name: string; txt: Record<string, string> }) => ipcRenderer.invoke('nearby:announce', own),
    stopAnnouncing: () => ipcRenderer.invoke('nearby:stop-announcing'),
    watch: () => ipcRenderer.invoke('nearby:watch'),
    onDevice: (listener: (device: unknown) => void) => {
      const handler = (_e: unknown, device: unknown) => listener(device)
      ipcRenderer.on('nearby:device', handler)
      return () => void ipcRenderer.removeListener('nearby:device', handler)
    },
    onLost: (listener: (lost: unknown) => void) => {
      const handler = (_e: unknown, lost: unknown) => listener(lost)
      ipcRenderer.on('nearby:lost', handler)
      return () => void ipcRenderer.removeListener('nearby:lost', handler)
    },
  },
})
