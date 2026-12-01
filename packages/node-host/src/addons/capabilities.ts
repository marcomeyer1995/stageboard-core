import { createSocket } from 'node:dgram'
import { z } from 'zod'
import type { AddonError } from 'shared-types'
import type { helperRunnerFor } from './helpers.js'
import type { DeviceSockets } from '../deviceSockets.js'
import type { NativeMidi } from '../nativeMidi.js'

/**
 * What an add-on may ask the world for (docs/36 §5, #964). The add-on holds no network handle, no socket and starts no program: it **asks**, with a
 * `request` for a capability, and this decides - against the `permissions` the band confirmed - and does it. A denied request sends nothing.
 */
export type CapabilityResult = { ok: true; body: unknown } | { ok: false; error: AddonError }
/** `onProgress(request, fraction)`: a helper's progress, for the host request (`forRequest`) the add-on is serving. */
export type Capabilities = (
  method: string,
  body: unknown,
  hooks?: {
    onProgress?: (request: number, fraction: number) => void
    /** Permissions for the one host request the add-on is serving (`forRequest`) - StageBoard's own, for this call only: the target a device's settings name. */
    grants?: readonly string[]
  },
) => Promise<CapabilityResult>

const MAX_HTTP_BODY = 8 * 1024 * 1024
const MAX_REDIRECTS = 5

const fail = (code: string, message: string, params?: AddonError['params']): CapabilityResult => ({ ok: false, error: { code, message, ...(params ? { params } : {}) } })
const denied = (capability: string, target: string): CapabilityResult => fail('permission.denied', `The add-on has no permission for ${capability} ${target}`, { capability, origin: target })

const HttpRequest = z.object({ url: z.string(), method: z.enum(['GET', 'POST', 'PUT', 'DELETE']).optional(), headers: z.record(z.string(), z.string()).optional(), body: z.string().optional() })
const UdpRequest = z.object({ forRequest: z.number().int().optional(), host: z.string().min(1), port: z.number().int().min(1).max(65535), bytes: z.instanceof(Uint8Array).refine((b) => b.length <= 8192, 'at most 8192 bytes') })
const MidiBytes = z.array(z.number().int().min(0).max(255))
const MidiOutRequest = z.object({
  forRequest: z.number().int().optional(),
  bytes: MidiBytes.min(1).max(65536),
  expectReply: z.object({ prefix: MidiBytes.max(16), timeoutMs: z.number().int().min(1).max(5000) }).optional(),
})
const HelperRequest = z.object({ helper: z.string().min(1), args: z.array(z.string()), forRequest: z.number().int().optional(), files: z.array(z.object({ name: z.string(), bytes: z.instanceof(Uint8Array) })).default([]) })

/** The body of a response, or `null` as soon as it is larger than `max` bytes - the rest is never read. */
async function readCapped(response: Response, max: number): Promise<Uint8Array | null> {
  if (!response.body) {
    const whole = new Uint8Array(await response.arrayBuffer())
    return whole.length > max ? null : whole
  }
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.length
    if (total > max) {
      await reader.cancel().catch(() => {})
      return null
    }
    chunks.push(value)
  }
  const out = new Uint8Array(total)
  let at = 0
  for (const chunk of chunks) (out.set(chunk, at), (at += chunk.length))
  return out
}

/** The origin of `url` when it is a plain http(s) URL without credentials; otherwise null - `user@host` is how an allowed-looking URL points elsewhere. */
function originOf(url: string): string | null {
  try {
    const parsed = new URL(url)
    if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || parsed.username || parsed.password) return null
    return parsed.origin
  } catch {
    return null
  }
}

export function createCapabilities(options: {
  permissions: readonly string[]
  helpers: ReturnType<typeof helperRunnerFor>
  fetchImpl?: typeof fetch
  /** This machine's MIDI ports (`nativeMidi.ts`); absent: no `midi-out` on this device. */
  midi?: NativeMidi
  /** The connections to network devices this host holds (`deviceSockets.ts`); absent: no `ws-out` on this device. */
  sockets?: DeviceSockets
}): Capabilities {
  const doFetch = options.fetchImpl ?? fetch
  const allowedOrigins = new Set(options.permissions.filter((p) => p.startsWith('http:')).map((p) => p.slice('http:'.length)))
  const udpTargets = new Set(options.permissions.filter((p) => p.startsWith('udp:') || p.startsWith('osc:')).map((p) => p.slice(p.indexOf(':') + 1)))
  const mayMidiOut = options.permissions.some((p) => p.startsWith('midi-out:'))
  const mayWsOut = options.permissions.some((p) => p.startsWith('ws-out:'))
  const declaredHelpers = new Set(options.permissions.filter((p) => p.startsWith('helper:')).map((p) => p.slice('helper:'.length)))
  let udp: ReturnType<typeof createSocket> | null = null

  async function http(raw: unknown): Promise<CapabilityResult> {
    const parsed = HttpRequest.safeParse(raw)
    if (!parsed.success) return fail('capability.invalid', 'capability.http needs {url, method?, headers?, body?}')
    let url = parsed.data.url
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const origin = originOf(url)
      // Every hop is checked, the first request and each redirect target: an allowed origin must not be a way to reach another one.
      if (!origin || !allowedOrigins.has(origin)) return denied('http', origin ?? url)
      const response = await doFetch(url, { method: parsed.data.method ?? 'GET', headers: parsed.data.headers, body: parsed.data.body, redirect: 'manual' }).catch((err: unknown) => err as Error)
      if (response instanceof Error) return fail('http.failed', response.message)
      const location = response.status >= 300 && response.status < 400 ? response.headers.get('location') : null
      if (location) {
        url = new URL(location, url).toString()
        continue
      }
      const declared = Number(response.headers.get('content-length') ?? 0)
      if (declared > MAX_HTTP_BODY) return fail('http.too-large', `The answer is larger than ${MAX_HTTP_BODY / 1024 / 1024} MB`)
      // Read as it arrives and stop at the cap: an answer with no (or a false) content-length must not be held in memory whole before it is refused.
      const read = await readCapped(response, MAX_HTTP_BODY)
      if (read === null) return fail('http.too-large', `The answer is larger than ${MAX_HTTP_BODY / 1024 / 1024} MB`)
      const bytes = read
      const headers: Record<string, string> = {}
      response.headers.forEach((value, key) => void (headers[key] = value))
      return { ok: true, body: { status: response.status, headers, body: new TextDecoder().decode(bytes) } }
    }
    return fail('http.too-many-redirects', 'Too many redirects')
  }

  async function sendUdp(raw: unknown, hooks?: Parameters<Capabilities>[2]): Promise<CapabilityResult> {
    const parsed = UdpRequest.safeParse(raw)
    if (!parsed.success) return fail('capability.invalid', 'capability.udp needs {host, port, bytes (<= 8192)}')
    const { host, port, bytes } = parsed.data
    // The manifest's targets, and the one a grant of THIS call names - a device's own settings, handed over by StageBoard, never chosen by the add-on.
    const granted = (hooks?.grants ?? []).filter((p) => p.startsWith('udp:')).map((p) => p.slice('udp:'.length))
    if (!udpTargets.has(`${host}:${port}`) && !granted.includes(`${host}:${port}`)) return denied('udp', `${host}:${port}`)
    udp ??= createSocket('udp4')
    const socket = udp
    return new Promise((resolve) => socket.send(bytes, port, host, (err) => resolve(err ? fail('udp.failed', err.message) : { ok: true, body: {} })))
  }

  /**
   * Bytes for the device the add-on drives (docs/32 §4, the app's `midi-out` on the envelope). The add-on never names a port: StageBoard grants,
   * for the one cue it hands over, the output of that device (`midi-out:<port>`, from the device's own settings). The manifest must ask for
   * `midi-out` at all; a request without a grant sends nothing.
   */
  async function midiOut(raw: unknown, hooks?: Parameters<Capabilities>[2]): Promise<CapabilityResult> {
    const parsed = MidiOutRequest.safeParse(raw)
    if (!parsed.success) return fail('capability.invalid', 'capability.midi-out needs {bytes (0-255), expectReply?: {prefix, timeoutMs <= 5000}}')
    const port = (hooks?.grants ?? []).find((p) => p.startsWith('midi-out:'))?.slice('midi-out:'.length)
    if (!mayMidiOut || !port) return denied('midi-out', port ?? 'without a device')
    if (!options.midi) return fail('midi.unavailable', 'This device has no MIDI')
    const { bytes, expectReply } = parsed.data
    if (!expectReply) return options.midi.send(port, bytes) ? { ok: true, body: { sent: true } } : fail('midi.no-port', `No MIDI output ${port}`, { port })
    const reply = await options.midi.sendAndWait(port, bytes, expectReply.prefix, expectReply.timeoutMs)
    return reply === undefined ? fail('midi.no-port', `No MIDI output ${port}`, { port }) : { ok: true, body: { sent: true, reply } }
  }

  /**
   * Text for the network device the add-on drives (manifest `wsDevice`, a Ui24R): StageBoard holds the connection to the address the band set up and
   * grants, for the one request it hands over, that device's connection (`ws-out:<logicalDeviceId>`). The add-on names no address.
   */
  function wsOut(raw: unknown, hooks?: Parameters<Capabilities>[2]): CapabilityResult {
    const asked = (raw ?? {}) as { text?: unknown }
    if (typeof asked.text !== 'string' || asked.text.length > 65536) return fail('capability.invalid', 'capability.ws-out needs {text (at most 64 KiB)}')
    const device = (hooks?.grants ?? []).find((p) => p.startsWith('ws-out:'))?.slice('ws-out:'.length)
    if (!mayWsOut || !device) return denied('ws-out', device ?? 'without a device')
    return options.sockets?.send(device, asked.text) ? { ok: true, body: { sent: true } } : fail('ws.not-connected', 'The device is not connected', { device })
  }

  async function helper(raw: unknown, hooks?: Parameters<Capabilities>[2]): Promise<CapabilityResult> {
    const parsed = HelperRequest.safeParse(raw)
    if (!parsed.success) return fail('capability.invalid', 'capability.helper needs {helper, args, files?}')
    if (!declaredHelpers.has(parsed.data.helper)) return denied('helper', parsed.data.helper)
    try {
      return { ok: true, body: await options.helpers(parsed.data.helper, parsed.data.args, (fraction) => (parsed.data.forRequest !== undefined ? hooks?.onProgress?.(parsed.data.forRequest, fraction) : undefined), parsed.data.files) }
    } catch (err) {
      return fail('helper.error', err instanceof Error ? err.message : String(err))
    }
  }

  return async (method, body, hooks) => {
    if (method === 'capability.http') return http(body)
    if (method === 'capability.udp') return sendUdp(body, hooks)
    if (method === 'capability.helper') return helper(body, hooks)
    if (method === 'capability.midi-out') return midiOut(body, hooks)
    if (method === 'capability.ws-out') return wsOut(body, hooks)
    return fail('capability.unknown', `Unknown capability ${method}`)
  }
}
