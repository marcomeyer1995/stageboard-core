import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { hostMessage, type HostMessage } from 'shared-types'

/**
 * When a host moves its hardware (MIDI ports, add-ons, jobs) from the band it serves to another one (#1116, Marco 2026-12-18).
 * Only ever on an explicit request - never because a device of another band starts a gig or practice. Two rules:
 *
 * 1. While a gig is running (the active band's show is playing or paused) the host never switches, whoever asks.
 * 2. On a Headless Host, the app (the stage map) may switch only if the host's owner turned "bands may take over the
 *    hardware" on - a setting on the host, off by default. A command typed on the host itself is always allowed.
 */
export interface HardwareSwitchPolicy {
  bandsMayTake(): boolean
  setBandsMayTake(on: boolean): void
}

/** A plain file on this box's own disk (`hardware-switch.json`), like the host role: it describes this host, not a band. */
export function createHardwareSwitchPolicy(stateDir: string | (() => string)): HardwareSwitchPolicy {
  const dir = () => (typeof stateDir === 'string' ? stateDir : stateDir())
  return {
    bandsMayTake() {
      try {
        return (JSON.parse(readFileSync(join(dir(), 'hardware-switch.json'), 'utf-8')) as { bandsMayTake?: unknown }).bandsMayTake === true
      } catch {
        return false
      }
    },
    setBandsMayTake(on) {
      mkdirSync(dir(), { recursive: true })
      writeFileSync(join(dir(), 'hardware-switch.json'), JSON.stringify({ bandsMayTake: on }))
    },
  }
}

export interface HardwareSwitchRequest {
  /** The band the hardware serves now, or null. */
  active: string | null
  target: string
  /** `app`: asked over the network from a device; `command`: typed on the host itself. */
  via: 'app' | 'command'
  /** A host without a screen. A host with one (desktop app, tablet) is switched by the person at it, in the app. */
  headless: boolean
  bandsMayTake: boolean
  gigRunning: boolean
}

export type HardwareSwitchRefusal = { status: 403 | 409 } & HostMessage

/** Null = go ahead. Staying on the same band, or taking a host that serves none, is never refused. */
export function hardwareSwitchRefusal(request: HardwareSwitchRequest): HardwareSwitchRefusal | null {
  const { active, target } = request
  if (active === null || active === target) return null
  if (request.gigRunning) return { status: 409, ...hostMessage('hardware.gigRunning') }
  if (request.via === 'app' && request.headless && !request.bandsMayTake) return { status: 403, ...hostMessage('hardware.takeoverOff') }
  return null
}
