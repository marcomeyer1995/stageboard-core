import { createJobRunners, JOB_IDS, type JobRunner } from 'sync-host'
import type { HostCapabilities } from 'shared-types'
import { BUILTIN_MANIFESTS } from '../lib/addonUi/builtinAddons'

/**
 * What a tablet host can do (#962, step 3/4). Only the power of the device decides, and **everything that is technically
 * feasible is allowed** (Marco, 2026-11-19): a tablet is not refused for being a tablet. What it does today is everything of
 * the shared host module - bands, sync, live channels, audio, accounts. What it does not do *yet* is said as that
 * ("not built for Android yet", feasible), never as "impossible", and each entry says in plain words why it would be slow and
 * how to improve it - so the person can decide to wait (overnight, charging) or to send the job to a stronger device.
 */
const NOT_BUILT = 'an Android version of it (not built yet)'

const SLOW_HEAVY =
  'A tablet works on this with a much weaker processor and far less memory than a laptop, so it takes much longer and the tablet gets hot and drains its battery. It can run overnight while charging. To make it faster: do it on a laptop (more cores, or a graphics card) or a newer, stronger tablet.'

const OSC_NOTE = 'Needs a network port the app can listen on; Android allows it, it is not built yet. Until then, send OSC to a laptop host.'

const NOTES: Record<string, string> = {
  'stem-separation': SLOW_HEAVY,
  speech: SLOW_HEAVY,
  'piper-speech': SLOW_HEAVY,
  'youtube-download': 'A tablet downloads YouTube itself with the add-on\'s Android helper (a separate app the band installs once); it does not yet do it for other devices. That works today on the tablet you hold.',
  'osc-in': OSC_NOTE,
  osc: OSC_NOTE,
  backup: 'Copying the band to a drive needs the folder access Android asks for; feasible, not built yet. Until then, back up on a laptop host.',
}

/**
 * Every add-on of the app with work for a host (runtime `host`/`both`, test stand-ins left out) - the same list a laptop host answers for
 * (#769), so the app can say of each one whether it runs on this host.
 */
const HOST_PLUGINS = BUILTIN_MANIFESTS.filter((manifest) => manifest.runtime !== 'device' && !manifest.id.startsWith('mock-')).map((manifest) => manifest.id)

export function createTabletCapabilities(
  device: { platform: string; arch?: string; cpuCores?: number; memoryMb?: number },
  ownPlugins: readonly string[] = [],
  /** `sharesApp`: the tablet runs a release build it can hand out at `/app` (#1052). */
  { sharesApp = false }: { sharesApp?: boolean } = {},
): HostCapabilities {
  // The same registry a Node host answers from (sync-host/jobRunners.ts, #964); what a tablet registers is runners that say "not built yet"
  // with the note the person reads - each one is replaced by a real runner when the job exists on Android.
  // A plug-in this device runs itself - its add-on's helper app is installed and trusted (`ownPlugins`) - lacks nothing; the others say "not built yet".
  const unbuilt = (id: string, kind: 'job' | 'plugin'): JobRunner => ({ id, kind, missing: () => (kind === 'plugin' && ownPlugins.includes(id) ? null : NOT_BUILT), ...(NOTES[id] ? { note: NOTES[id] } : {}) })
  // Handing out the app (#1052): the installed release build, streamed natively - a dev build has none to share.
  const appDistribution: JobRunner = { id: 'app-distribution', kind: 'job', missing: () => (sharesApp ? null : 'the release app (this is a dev build)'),
    note: 'A tablet hands out the app it runs itself. A dev build is not handed out - it is a second app beside the release app; a device on this tablet then gets its update from a laptop host the band lists.',
  }
  const runners = createJobRunners([...JOB_IDS.map((id) => (id === 'app-distribution' ? appDistribution : unbuilt(id, 'job'))), ...HOST_PLUGINS.map((id) => unbuilt(id, 'plugin'))])
  return runners.capabilities(
    { kind: 'android', platform: device.platform, arch: device.arch ?? 'unknown', ...(device.cpuCores && device.cpuCores > 0 ? { cpuCores: Math.floor(device.cpuCores) } : {}), ...(device.memoryMb && device.memoryMb > 0 ? { memoryMb: Math.floor(device.memoryMb) } : {}) },
    { plugins: HOST_PLUGINS, notBuilt: NOT_BUILT },
  )
}

/** The device as the browser tells it - best effort: absent values stay out of the answer rather than being invented. */
export function deviceFromBrowser(): { platform: string; cpuCores?: number; memoryMb?: number } {
  const nav = typeof navigator === 'undefined' ? undefined : (navigator as Navigator & { deviceMemory?: number })
  return {
    platform: 'android',
    ...(nav?.hardwareConcurrency ? { cpuCores: nav.hardwareConcurrency } : {}),
    // `deviceMemory` is in GB and capped by the browser (a coarse hint, not a measurement).
    ...(nav?.deviceMemory ? { memoryMb: Math.round(nav.deviceMemory * 1024) } : {}),
  }
}
