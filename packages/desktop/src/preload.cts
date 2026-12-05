// The desktop app's bridge to the page (#780): the host pairing the Android shell offers, here over IPC to the main process. The page sees it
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
})
