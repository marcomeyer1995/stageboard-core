import jsQR from 'jsqr'
import QRCode from 'qrcode'

/** Renders `text` as a QR code data URL - a thin wrapper so `InviteBandView.tsx` stays UI-only,
 * matching how `workspaceDb.ts` wraps PouchDB rather than components touching a 3rd-party
 * library directly. `text` is normally `buildJoinUrl`'s output below.
 *
 * Read by a camera from another screen (#1181): the standard quiet zone of 4 modules (with 1 the code's finder patterns ran into a
 * dark page) and rendered large enough to stay sharp at the size it is shown. */
export function renderQrCode(text: string): Promise<string> {
  return QRCode.toDataURL(text, { margin: 4, width: 640, color: { dark: '#000000', light: '#ffffff' } })
}

/** Decodes one camera frame's `ImageData` into a QR code's text, or `null` if none is found -
 * the fallback of `createQrReader` below. Light-on-dark codes too (#1181). Pass the
 * result to `parseJoinPayload` to get the workspace/code pair back out. */
export function decodeQrFrame(imageData: ImageData): string | null {
  const result = jsQR(imageData.data, imageData.width, imageData.height, { inversionAttempts: 'attemptBoth' })
  return result?.data ?? null
}

interface DetectedBarcode {
  rawValue: string
}
interface BarcodeDetectorLike {
  detect(source: CanvasImageSource): Promise<DetectedBarcode[]>
}
interface BarcodeDetectorClass {
  new (options: { formats: string[] }): BarcodeDetectorLike
  getSupportedFormats(): Promise<string[]>
}

/** Reads a QR code from a canvas: the platform's barcode detector where there is one (Android's WebView and Chrome - far more
 * tolerant of blur, glare and small modules than jsQR, #1181), jsQR otherwise. */
export type QrReader = (canvas: HTMLCanvasElement) => Promise<string | null>

export async function createQrReader(): Promise<{ read: QrReader; platform: boolean }> {
  const Detector = (globalThis as { BarcodeDetector?: BarcodeDetectorClass }).BarcodeDetector
  try {
    if (Detector && (await Detector.getSupportedFormats()).includes('qr_code')) {
      const detector = new Detector({ formats: ['qr_code'] })
      return {
        platform: true,
        read: async (canvas) => (await detector.detect(canvas))[0]?.rawValue ?? null,
      }
    }
  } catch {
    // No working detector: jsQR below.
  }
  return {
    platform: false,
    read: async (canvas) => {
      const ctx = canvas.getContext('2d', { willReadFrequently: true })
      return ctx ? decodeQrFrame(ctx.getImageData(0, 0, canvas.width, canvas.height)) : null
    },
  }
}

/** The part of a camera frame that is read: the centre square (what lies under the scanner's frame), scaled down to at most
 * `maxSide` - jsQR's time grows with the pixels, the platform detector gets the full resolution. */
export function scanCrop(videoWidth: number, videoHeight: number, maxSide: number): { sx: number; sy: number; side: number; out: number } {
  const side = Math.min(videoWidth, videoHeight)
  return { sx: Math.round((videoWidth - side) / 2), sy: Math.round((videoHeight - side) / 2), side, out: Math.min(side, maxSide) }
}

/** Builds the URL an invite QR code encodes (see #21 seventh follow-up, at Marco's explicit
 * request) - a real `https://` URL, not just `workspaceId:code` text, so a phone's *native*
 * camera app can open it directly and land on the right Host before the PWA is even
 * running, not just the in-app scanner. `host` is normally the host's own current LAN IP
 * (`InviteBandView.tsx` fetches it fresh via `fetchLanIp()` every time the screen opens) -
 * baking in an address that might later change is exactly why re-opening "Einladen" always
 * re-embeds whatever the address currently is, rather than reusing a cached QR. */
export function buildJoinUrl(host: string, workspaceId: string, code: string, certFingerprint: string | null = null): string {
  const url = new URL(`https://${host}/`)
  url.searchParams.set('ws', workspaceId)
  url.searchParams.set('code', code)
  // The host certificate's SHA-256 fingerprint: the native app pins it when pairing (#348).
  if (certFingerprint) url.searchParams.set('fp', certFingerprint)
  return url.toString()
}

/** The inverse of `buildJoinUrl` - also still accepts the older plain `workspaceId:code` text
 * (2026-09-01's original WiFi-style QR format), so a code printed before this URL-based format
 * existed keeps scanning correctly. Used by both `JoinBandView.tsx`'s in-app scanner and, for a
 * `?ws=&code=` link opened fresh (no app running yet), `App.tsx`'s startup check. */
export interface JoinPayload {
  workspaceId: string
  code: string
  /** Only from a URL-format QR: the host's host, and its certificate fingerprint if the QR has one. */
  host?: string
  fingerprint?: string
}

export function parseJoinPayload(text: string): JoinPayload | null {
  try {
    const url = new URL(text)
    const workspaceId = url.searchParams.get('ws')
    const code = url.searchParams.get('code')
    const fingerprint = url.searchParams.get('fp')
    if (workspaceId && code) return { workspaceId, code, host: url.host, ...(fingerprint ? { fingerprint } : {}) }
  } catch {
    // Not a URL - fall through to the legacy plain-text format below.
  }
  // No '/' check: rules out an unrelated URL (any real one contains at least the "//" after its
  // scheme) reaching here as a false-positive "workspaceId:code" pair via its own first ':' -
  // a real workspaceId/code pair never contains one.
  const separatorIndex = text.indexOf(':')
  if (separatorIndex > 0 && separatorIndex < text.length - 1 && !text.includes('/')) {
    return { workspaceId: text.slice(0, separatorIndex), code: text.slice(separatorIndex + 1) }
  }
  return null
}
