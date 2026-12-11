import { create } from 'zustand'
import { persist } from 'zustand/middleware'

/**
 * This device's own automatic backup (#363, Marco 2026-12-10: every device can, set per device): a folder chosen once (internal
 * storage, SD card, USB stick), a time of day and how many backups of each band stay. Then the app writes every band it holds
 * as a band ZIP there each day - the same file as "Download backup". Android app only (a browser cannot write into a folder).
 */
export interface AutoBackupStatus {
  lastRunAt: string | null
  lastSuccessAt: string | null
  /** Why the last run failed, null when it worked. */
  lastError: string | null
  /** Audio files the last backup could not take along (not on this device, the host not reachable). */
  missingAudio: string[]
}

interface AutoBackupState extends AutoBackupStatus {
  folder: { uri: string; name: string } | null
  dailyAt: string
  keep: number
  enabled: boolean
  /** A backup is being written right now (not kept). */
  running: boolean
  setFolder: (folder: { uri: string; name: string } | null) => void
  setDailyAt: (dailyAt: string) => void
  setKeep: (keep: number) => void
  setEnabled: (enabled: boolean) => void
  setRunning: (running: boolean) => void
  recordRun: (status: Partial<AutoBackupStatus> & { lastRunAt: string }) => void
}

export const AUTO_BACKUP_DEFAULTS = { dailyAt: '03:00', keep: 7 } as const

export const useAutoBackupStore = create<AutoBackupState>()(
  persist(
    (set) => ({
      folder: null,
      dailyAt: AUTO_BACKUP_DEFAULTS.dailyAt,
      keep: AUTO_BACKUP_DEFAULTS.keep,
      enabled: false,
      running: false,
      lastRunAt: null,
      lastSuccessAt: null,
      lastError: null,
      missingAudio: [],
      setFolder: (folder) => set({ folder, enabled: folder !== null }),
      setDailyAt: (dailyAt) => set({ dailyAt }),
      setKeep: (keep) => set({ keep }),
      setEnabled: (enabled) => set({ enabled }),
      setRunning: (running) => set({ running }),
      recordRun: (status) => set(status),
    }),
    {
      name: 'stageboard-auto-backup',
      version: 1,
      partialize: (state) => {
        const kept: Partial<AutoBackupState> = { ...state }
        delete kept.running
        return kept
      },
    },
  ),
)
