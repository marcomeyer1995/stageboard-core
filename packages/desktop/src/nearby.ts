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
  /** Looks at the addresses again now - a hotspot opened or closed. */
  refresh(): void
  stop(): Promise<void>
}

/** Where to announce and listen: the LAN, and the computer's own hotspot while it is open. */
export interface NearbyAddress {
  address: string
  /** The computer's own hotspot: node-host's responder is not there, so the host service is answered here too. */
  hotspot: boolean
}

/** The host this computer runs, for its hotspot - the same records node-host gives on the LAN (`_stageboard._tcp`). */
export interface HostService {
  instance: string
  port: number
  fingerprint: string
}

export const HOST_TYPE = '_stageboard._tcp.local'

export interface NearbyOptions {
  /** The addresses to work on now - none without a network. */
  addresses: () => NearbyAddress[]
  /** The name the computer answers to (`<hostname>.local`). */
  target: string
  found: (device: HeardService) => void
  lost: (service: string) => void
  log: (message: string) => void
  /** Before the socket opens for the first time - Windows asks about its firewall then (main.ts). */
  beforeListen?: () => Promise<void>
  /** The host running on this computer, or null. */
  hostService?: () => HostService | null
  now?: () => number
}

/** The host service's records on the hotspot, when the query asks for it. */
export function hostServiceRecords(questions: readonly { name: string; type: string }[], host: HostService, target: string, address: string): { answers: Rec[]; additionals: Rec[] } | null {
  const instance = `${host.instance.replace(/\./g, ' ')}.${HOST_TYPE}`
  const asked = questions.some((q) => (q.name.toLowerCase() === HOST_TYPE && (q.type === 'PTR' || q.type === 'ANY')) || q.name.toLowerCase() === instance.toLowerCase())
  if (!asked) return null
  return {
    answers: [{ name: HOST_TYPE, type: 'PTR', ttl: TTL, data: instance }],
    additionals: [
      { name: instance, type: 'SRV', ttl: TTL, flush: true, data: { port: host.port, target } },
      { name: instance, type: 'TXT', ttl: TTL, flush: true, data: ['v=1', `fp=${host.fingerprint}`] },
      { name: target, type: 'A', ttl: TTL, flush: true, data: address },
    ],
  }
}

/** Opens 5353 for one address like node-host's responder (mdnsResponder.ts createMdnsSocket): bind on all, multicast out on that address. */
function openSocket(address: string): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = createSocket({ type: 'udp4', reuseAddr: true })
    socket.once('error', reject)
    socket.bind(MDNS_PORT, () => {
      socket.removeListener('error', reject)
      try {
        socket.addMembership(MDNS_GROUP, address)
        socket.setMulticastTTL(255)
        socket.setMulticastLoopback(true)
        socket.setMulticastInterface(address)
        resolve(socket)
      } catch (err) {
        socket.close()
        reject(err)
      }
    })
  })
}

interface Link {
  mdns: ReturnType<typeof makeMdns>
  hotspot: boolean
  /** On the hotspot: who was heard there lately (address -> when). */
  peers: Map<string, number>
}

/**
 * The devices heard on a hotspot lately, to send to directly as well. Multicast from the computer's own access point does not always
 * reach them (Linux, MediaTek MT7922: a phone in the hotspot never got one; unicast arrives) - so on the hotspot every mDNS answer also
 * goes to each of them on port 5353, which mDNS listeners accept.
 */
export function freshPeers(peers: Map<string, number>, at: number, maxAgeMs: number): string[] {
  for (const [address, heard] of peers) if (at - heard > maxAgeMs) peers.delete(address)
  return [...peers.keys()]
}

export function createNearby(options: NearbyOptions): Nearby {
  const now = options.now ?? Date.now
  let own: OwnAnnouncement | null = null
  let watching = false
  let hinted = false
  let timer: ReturnType<typeof setInterval> | null = null
  /** One mDNS socket per address (LAN, hotspot). */
  const links = new Map<string, Link>()
  const opening = new Set<string>()
  const known = new Map<string, HeardService & { at: number }>()

  const instance = () => (own ? `${own.name.replace(/\./g, ' ')}.${DEVICE_TYPE}` : null)
  const records = (address: string, ttl?: number) => (own ? announcementRecords(own, options.target, address, ttl) : null)
  type Packet = Parameters<ReturnType<typeof makeMdns>['respond']>[0]
  const sendOn = (link: Link, packet: { answers: Rec[]; additionals: Rec[] } | null) => {
    if (!packet) return
    link.mdns.respond(packet as unknown as Packet)
    if (!link.hotspot) return
    for (const address of freshPeers(link.peers, now(), EXPIRE_AFTER_MS)) link.mdns.respond(packet as unknown as Packet, { address, port: MDNS_PORT })
  }
  const sendAll = (ttl?: number) => {
    for (const [address, link] of links) sendOn(link, records(address, ttl))
  }
  const askAll = () => {
    for (const link of links.values()) link.mdns.query({ questions: [{ name: DEVICE_TYPE, type: 'PTR' }] })
  }

  async function open(at: NearbyAddress): Promise<void> {
    if (links.has(at.address) || opening.has(at.address)) return
    opening.add(at.address)
    try {
      if (!hinted) {
        await options.beforeListen?.()
        hinted = true
      }
      const socket = await openSocket(at.address)
      const mdns = makeMdns({ socket, bind: false })
      const link: Link = { mdns, hotspot: at.hotspot, peers: new Map() }
      /** A device newly heard on the hotspot gets the announcement directly at once (see freshPeers). */
      const heardFrom = (address: string) => {
        if (!link.hotspot || address === at.address) return
        const isNew = !link.peers.has(address)
        link.peers.set(address, now())
        const own = records(at.address)
        if (isNew && own) link.mdns.respond(own as unknown as Packet, { address, port: MDNS_PORT })
      }
      links.set(at.address, link)
      mdns.on('error', (err) => options.log(`nearby mDNS on ${at.address}: ${String(err)}`))
      mdns.on('query', (query, rinfo) => {
        heardFrom(rinfo.address)
        const answer = records(at.address)
        if (answer && asksForDevices(query.questions, instance())) sendOn(link, answer)
        const host = link.hotspot ? options.hostService?.() : null
        if (host) sendOn(link, hostServiceRecords(query.questions, host, options.target, at.address))
      })
      mdns.on('response', (response, rinfo) => {
        heardFrom(rinfo.address)
        const { heard, gone } = devicesInResponse([...response.answers, ...(response.additionals ?? [])] as Rec[], rinfo.address)
        for (const device of heard) {
          if (device.service === instance()) continue
          known.set(device.service, { ...device, at: now() })
          options.found(device)
        }
        for (const service of gone) if (known.delete(service)) options.lost(service)
      })
      sendOn(link, records(at.address))
      if (watching) mdns.query({ questions: [{ name: DEVICE_TYPE, type: 'PTR' }] })
    } catch (err) {
      options.log(`nearby mDNS on ${at.address} not open yet: ${String(err)}`)
    } finally {
      opening.delete(at.address)
    }
  }

  /** The addresses now: a socket for each new one, none for one that went (another network, a closed hotspot). */
  function follow(): void {
    const wanted = options.addresses()
    for (const [address, link] of links) {
      if (!wanted.some((w) => w.address === address)) {
        link.mdns.destroy()
        links.delete(address)
      }
    }
    for (const at of wanted) void open(at)
  }

  /** Every 20 s: the addresses may have changed, devices not heard for a while are gone, the others are asked again. */
  function tick(): void {
    follow()
    for (const [service, device] of known) if (now() - device.at > EXPIRE_AFTER_MS) {
      known.delete(service)
      options.lost(service)
    }
    if (watching) askAll()
  }

  timer = setInterval(tick, QUERY_EVERY_MS)
  timer.unref?.()

  return {
    announce(next) {
      const before = instance()
      // Renamed: the old instance says goodbye, so listeners drop it at once.
      if (own && before !== `${next.name.replace(/\./g, ' ')}.${DEVICE_TYPE}`) sendAll(0)
      own = next
      sendAll()
      follow()
    },
    stopAnnouncing() {
      sendAll(0)
      own = null
    },
    watch() {
      if (watching) {
        for (const device of known.values()) options.found({ service: device.service, address: device.address, txt: device.txt })
        return
      }
      watching = true
      askAll()
      follow()
    },
    refresh: tick,
    async stop() {
      if (timer) clearInterval(timer)
      sendAll(0)
      const running = [...links.values()]
      links.clear()
      await Promise.all(running.map((link) => new Promise<void>((resolve) => link.mdns.destroy(() => resolve()))))
    },
  }
}
