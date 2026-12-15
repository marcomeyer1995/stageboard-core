import { createSocket, type Socket } from 'node:dgram'
import makeMdns from 'multicast-dns'

/**
 * The computer as a device nearby (docs/39 layer 2, #1131): the desktop app announces itself on `_sbdevice._tcp` like the Android app -
 * host or not - and hears the other devices. It listens on 5353, so Windows asks about its firewall once (main.ts says beforehand what to
 * choose). The page decides what is announced (shared-types `announcementTxt`); this module only speaks mDNS.
 */

export const DEVICE_TYPE = '_sbdevice._tcp.local'
const MDNS_GROUP = '224.0.0.251'
const MDNS_PORT = 5353
const TTL = 120
/** Asks again this often - a device that did not hear a query keeps its entry fresh by answering it. */
export const QUERY_EVERY_MS = 20_000
/** A device not heard for this long is gone (the Android responder uses the same, HotspotMdns.java). */
export const EXPIRE_AFTER_MS = 75_000

export interface OwnAnnouncement {
  /** The DNS-SD instance label, without the service type. */
  name: string
  txt: Record<string, string>
}

export interface HeardService {
  /** The full instance name - the page's key for this device. */
  service: string
  address: string | null
  txt: Record<string, string>
}

interface Rec {
  name: string
  type: string
  ttl?: number
  flush?: boolean
  data?: unknown
}

/** The records that announce this device: PTR to its instance, SRV, TXT and the computer's address. */
export function announcementRecords(own: OwnAnnouncement, target: string, address: string, ttl = TTL): { answers: Rec[]; additionals: Rec[] } {
  const instance = `${own.name.replace(/\./g, ' ')}.${DEVICE_TYPE}`
  // The device has no port of its own; a host's port rides in the TXT (hp). SRV needs one: the host port when there is one, else 9 (discard).
  const port = Number(own.txt.hp) > 0 ? Number(own.txt.hp) : 9
  // The records only this device owns carry "cache flush" (RFC 6762 §10.2): they replace what a listener holds instead of adding to it -
  // otherwise a changed TXT (a role, "may become host") sits beside the old one. Not on a goodbye.
  const flush = ttl > 0
  return {
    answers: [{ name: DEVICE_TYPE, type: 'PTR', ttl, data: instance }],
    additionals: [
      { name: instance, type: 'SRV', ttl, flush, data: { port, target } },
      { name: instance, type: 'TXT', ttl, flush, data: Object.entries(own.txt).map(([k, v]) => `${k}=${v}`) },
      { name: target, type: 'A', ttl, flush, data: address },
    ],
  }
}

/** Whether a query asks for devices (or for this one by name). */
export function asksForDevices(questions: readonly { name: string; type: string }[], instance: string | null): boolean {
  return questions.some((q) => {
    const name = q.name.toLowerCase()
    return (name === DEVICE_TYPE && (q.type === 'PTR' || q.type === 'ANY')) || (instance !== null && name === instance.toLowerCase())
  })
}

function txtEntries(data: unknown): Record<string, string> {
  const out: Record<string, string> = {}
  for (const entry of Array.isArray(data) ? data : [data]) {
    const text = Buffer.isBuffer(entry) ? entry.toString('utf8') : typeof entry === 'string' ? entry : ''
    const at = text.indexOf('=')
    if (at > 0) out[text.slice(0, at)] = text.slice(at + 1)
  }
  return out
}

/**
 * The devices one mDNS response tells about: each instance with its TXT and address (A of its SRV target, else the sender's address).
 * `gone`: instances the response says goodbye to (TTL 0). Instances without a TXT are left out - nothing to show yet.
 */
export function devicesInResponse(records: readonly Rec[], from: string): { heard: HeardService[]; gone: string[] } {
  const instances = new Set<string>()
  const gone: string[] = []
  for (const r of records) {
    if (r.type === 'PTR' && r.name.toLowerCase() === DEVICE_TYPE && typeof r.data === 'string') {
      if (r.ttl === 0) gone.push(r.data)
      else instances.add(r.data)
    }
    if ((r.type === 'TXT' || r.type === 'SRV') && r.name.toLowerCase().endsWith(`.${DEVICE_TYPE}`) && r.ttl !== 0) instances.add(r.name)
  }
  const heard: HeardService[] = []
  for (const service of instances) {
    if (gone.includes(service)) continue
    const txt = records.find((r) => r.type === 'TXT' && r.name === service)
    if (!txt) continue
    const srv = records.find((r) => r.type === 'SRV' && r.name === service)?.data as { target?: string } | undefined
    const a = srv?.target ? records.find((r) => r.type === 'A' && r.name === srv.target)?.data : undefined
    heard.push({ service, address: typeof a === 'string' ? a : from, txt: txtEntries(txt.data) })
  }
  return { heard, gone }
}

export interface Nearby {
  announce(own: OwnAnnouncement): void
  stopAnnouncing(): void
  /** Starts listening (once); later calls send every device known so far again - the page reloaded. */
  watch(): void
  stop(): Promise<void>
}

export interface NearbyOptions {
  /** The computer's LAN address now, or null without a network. */
  lanAddress: () => string | null
  /** The name the computer answers to (`<hostname>.local`). */
  target: string
  found: (device: HeardService) => void
  lost: (service: string) => void
  log: (message: string) => void
  /** Before the socket opens for the first time - Windows asks about its firewall then (main.ts). */
  beforeListen?: () => Promise<void>
  now?: () => number
}

/** Opens 5353 on the LAN address like node-host's responder (mdnsResponder.ts createMdnsSocket): bind on all, multicast out on the LAN. */
function openSocket(lan: string): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = createSocket({ type: 'udp4', reuseAddr: true })
    socket.once('error', reject)
    socket.bind(MDNS_PORT, () => {
      socket.removeListener('error', reject)
      try {
        socket.addMembership(MDNS_GROUP, lan)
        socket.setMulticastTTL(255)
        socket.setMulticastLoopback(true)
        socket.setMulticastInterface(lan)
        resolve(socket)
      } catch (err) {
        socket.close()
        reject(err)
      }
    })
  })
}

export function createNearby(options: NearbyOptions): Nearby {
  const now = options.now ?? Date.now
  let own: OwnAnnouncement | null = null
  let mdns: ReturnType<typeof makeMdns> | null = null
  let lan: string | null = null
  let watching = false
  let opening = false
  let timer: ReturnType<typeof setInterval> | null = null
  const known = new Map<string, HeardService & { at: number }>()

  const instance = () => (own ? `${own.name.replace(/\./g, ' ')}.${DEVICE_TYPE}` : null)
  const records = (ttl?: number) => (own && lan ? announcementRecords(own, options.target, lan, ttl) : null)
  type Packet = Parameters<ReturnType<typeof makeMdns>['respond']>[0]
  const send = (packet: { answers: Rec[]; additionals: Rec[] }) => mdns?.respond(packet as unknown as Packet)
  const ask = () => mdns?.query({ questions: [{ name: DEVICE_TYPE, type: 'PTR' }] })

  async function open(): Promise<void> {
    if (mdns || opening) return
    const address = options.lanAddress()
    if (!address) return
    opening = true
    try {
      await options.beforeListen?.()
      const socket = await openSocket(address)
      lan = address
      mdns = makeMdns({ socket, bind: false })
      mdns.on('error', (err) => options.log(`nearby mDNS: ${String(err)}`))
      mdns.on('query', (query) => {
        const answer = records()
        if (answer && asksForDevices(query.questions, instance())) send(answer)
      })
      mdns.on('response', (response, rinfo) => {
        const { heard, gone } = devicesInResponse([...response.answers, ...(response.additionals ?? [])] as Rec[], rinfo.address)
        for (const device of heard) {
          if (device.service === instance()) continue
          known.set(device.service, { ...device, at: now() })
          options.found(device)
        }
        for (const service of gone) if (known.delete(service)) options.lost(service)
      })
      const announcement = records()
      if (announcement) send(announcement)
      if (watching) ask()
    } catch (err) {
      options.log(`nearby mDNS not open yet: ${String(err)}`)
    } finally {
      opening = false
    }
  }

  /** Every 20 s: the network may have come (or changed address), devices not heard for a while are gone, the others are asked again. */
  function tick(): void {
    const address = options.lanAddress()
    if (mdns && address !== lan) {
      // Another network: the socket belongs to the old address.
      mdns.destroy()
      mdns = null
    }
    if (!mdns) void open()
    for (const [service, device] of known) if (now() - device.at > EXPIRE_AFTER_MS) {
      known.delete(service)
      options.lost(service)
    }
    if (watching) ask()
  }

  timer = setInterval(tick, QUERY_EVERY_MS)
  timer.unref?.()

  return {
    announce(next) {
      const before = instance()
      const previous = records(0)
      own = next
      // Renamed: the old instance says goodbye, so listeners drop it at once.
      if (previous && before !== instance()) send(previous)
      if (!mdns) void open()
      else {
        const announcement = records()
        if (announcement) send(announcement)
      }
    },
    stopAnnouncing() {
      const goodbye = records(0)
      if (goodbye) send(goodbye)
      own = null
    },
    watch() {
      if (watching) {
        for (const device of known.values()) options.found({ service: device.service, address: device.address, txt: device.txt })
        return
      }
      watching = true
      if (!mdns) void open()
      else ask()
    },
    async stop() {
      if (timer) clearInterval(timer)
      const goodbye = records(0)
      if (goodbye) send(goodbye)
      const running = mdns
      mdns = null
      if (running) await new Promise<void>((resolve) => running.destroy(() => resolve()))
    },
  }
}
