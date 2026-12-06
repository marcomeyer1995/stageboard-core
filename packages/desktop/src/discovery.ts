import { createSocket } from 'node:dgram'
import makeMdns from 'multicast-dns'

/** A host announcing itself on the network - `_stageboard._tcp`, the same the Android app looks for (#351, mdnsResponder.ts). */
export interface AnnouncedHost {
  name: string
  address: string
  port: number
  fingerprint: string | null
}

const SERVICE = '_stageboard._tcp.local'
/** Where a question goes; the answers come back to the port it was asked from. */
const MDNS_GROUP = { address: '224.0.0.251', port: 5353 }

interface Answer {
  name: string
  type: string
  data: unknown
}

/** What the answers so far say: each instance with its port, address and fingerprint - instances still missing a part are left out. */
export function hostsFromAnswers(answers: readonly Answer[]): AnnouncedHost[] {
  const instances = new Set(answers.filter((a) => a.type === 'PTR' && a.name === SERVICE).map((a) => String(a.data)))
  const hosts: AnnouncedHost[] = []
  for (const instance of instances) {
    const srv = answers.find((a) => a.type === 'SRV' && a.name === instance)?.data as { port: number; target: string } | undefined
    if (!srv) continue
    const address = answers.find((a) => a.type === 'A' && a.name === srv.target)?.data
    if (typeof address !== 'string') continue
    const txt = answers.find((a) => a.type === 'TXT' && a.name === instance)?.data
    const entries = (Array.isArray(txt) ? txt : [txt]).map((x) => (Buffer.isBuffer(x) ? x.toString('utf8') : String(x ?? '')))
    const fp = entries.find((e) => e.startsWith('fp='))?.slice(3) ?? null
    hosts.push({ name: instance.slice(0, -(SERVICE.length + 1)), address, port: srv.port, fingerprint: fp })
  }
  return hosts
}

/** Asks the network for StageBoard hosts and collects the answers for `timeoutMs`. */
export function discoverHosts(timeoutMs: number): Promise<AnnouncedHost[]> {
  return new Promise((resolve) => {
    const answers: Answer[] = []
    let mdns: ReturnType<typeof makeMdns>
    try {
      // Asks from a port of its own and never listens on 5353 (RFC 6762 §6.7, "legacy unicast"): hosts answer straight back to it.
      // Listening on 5353 is what made Windows ask about its firewall on a player's first start - a player only asks, it serves nothing.
      mdns = makeMdns({ socket: createSocket({ type: 'udp4' }), bind: false, multicast: false })
    } catch {
      resolve([])
      return
    }
    mdns.on('response', (response) => {
      for (const record of [...response.answers, ...(response.additionals ?? [])]) if ('data' in record) answers.push({ name: record.name, type: record.type, data: record.data })
    })
    mdns.on('error', () => undefined)
    const ask = () => mdns.query({ questions: [{ name: SERVICE, type: 'PTR' }] }, MDNS_GROUP)
    ask()
    setTimeout(ask, Math.min(1_000, timeoutMs / 2))
    setTimeout(() => {
      mdns.destroy()
      resolve(hostsFromAnswers(answers))
    }, timeoutMs)
  })
}
