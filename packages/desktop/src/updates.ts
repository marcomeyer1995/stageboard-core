import electronUpdater, { type UpdateInfo } from 'electron-updater'

const { autoUpdater } = electronUpdater

/** The session electron-updater downloads in (its NET_SESSION_NAME) - it needs the same certificate pinning as the window. */
export const UPDATER_SESSION = 'electron-updater'

/**
 * Updates of the desktop app (#780, docs/33 §3). A player asks the band's host it is paired with - `/app/desktop`, the packages the host's
 * deploy built (scripts/build-desktop-app.sh) - the way the Android app asks for /app/stageboard.apk. With "Update automatically" on, a new
 * version downloads in the background and installs when StageBoard quits; off, the tray only says that one is there and installs on a click.
 * Nothing restarts by itself in the middle of a rehearsal.
 */

export interface UpdateState {
  /** A newer version the host offers. */
  available: string | null
  /** Downloaded and ready: installs when StageBoard quits, or now on a click. */
  ready: string | null
}

const CHECK_EVERY_MS = 6 * 60 * 60 * 1000

export function createUpdates(options: { enabled: () => boolean; automatic: () => boolean; changed: (state: UpdateState) => void; log: (message: string) => void }) {
  const state: UpdateState = { available: null, ready: null }
  let feed: string | null = null
  let installWhenReady = false
  let timer: ReturnType<typeof setInterval> | null = null

  autoUpdater.logger = null
  // The host may not answer byte ranges; the whole package is small enough on the local network.
  autoUpdater.disableDifferentialDownload = true
  autoUpdater.on('update-available', (info: UpdateInfo) => {
    state.available = info.version
    options.changed({ ...state })
  })
  autoUpdater.on('update-not-available', () => {
    state.available = null
    options.changed({ ...state })
  })
  autoUpdater.on('update-downloaded', (info: UpdateInfo) => {
    state.ready = info.version
    options.changed({ ...state })
    if (installWhenReady) autoUpdater.quitAndInstall()
  })
  autoUpdater.on('error', (err: Error) => options.log(`update: ${err.message}`))

  async function check(): Promise<void> {
    if (!feed || !options.enabled()) return
    const automatic = options.automatic()
    autoUpdater.autoDownload = automatic
    autoUpdater.autoInstallOnAppQuit = automatic
    autoUpdater.setFeedURL({ provider: 'generic', url: feed })
    try {
      await autoUpdater.checkForUpdates()
    } catch (err) {
      options.log(`update check: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  return {
    state: (): UpdateState => ({ ...state }),
    /** The host the app is paired with now - null while it is not paired. A new host is asked right away. */
    hostChanged(hostUrl: string | null): void {
      const next = hostUrl ? `${hostUrl.replace(/\/+$/, '')}/app/desktop` : null
      if (next === feed) return
      feed = next
      timer ??= setInterval(() => void check(), CHECK_EVERY_MS)
      void check()
    },
    /** "Update automatically" turned on or off: asked again with the new setting. */
    settingChanged: (): Promise<void> => check(),
    /** The tray's click: install now - downloading first when the version is not here yet. */
    installNow(): void {
      if (state.ready) {
        autoUpdater.quitAndInstall()
        return
      }
      installWhenReady = true
      void autoUpdater.downloadUpdate().catch((err: unknown) => options.log(`update download: ${err instanceof Error ? err.message : String(err)}`))
    },
  }
}
