import { describe, expect, it } from 'vitest'
import QRCode from 'qrcode'
import { buildJoinUrl, decodeQrFrame, parseJoinPayload, renderQrCode, scanCrop } from './qrCode'

describe('renderQrCode', () => {
  it('renders a QR code as a PNG data URL', async () => {
    const url = await renderQrCode('12345678')
    expect(url).toMatch(/^data:image\/png;base64,/)
  })
})

describe('decodeQrFrame', () => {
  it('returns null for a blank frame (no QR code present)', () => {
    const width = 64
    const height = 64
    const blank = new ImageData(width, height)
    expect(decodeQrFrame(blank)).toBeNull()
  })


  // Pixels drawn by hand from the code's module matrix (happy-dom has no working canvas).
  const draw = (text: string, inverted: boolean): ImageData => {
    const { modules } = QRCode.create(text, { errorCorrectionLevel: 'M' })
    const scale = 4
    const quiet = 4
    const side = (modules.size + 2 * quiet) * scale
    const image = new ImageData(side, side)
    for (let y = 0; y < side; y++)
      for (let x = 0; x < side; x++) {
        const mx = Math.floor(x / scale) - quiet
        const my = Math.floor(y / scale) - quiet
        const dark = mx >= 0 && my >= 0 && mx < modules.size && my < modules.size && modules.get(my, mx) === 1
        const value = dark !== inverted ? 0 : 255
        const i = (y * side + x) * 4
        image.data[i] = image.data[i + 1] = image.data[i + 2] = value
        image.data[i + 3] = 255
      }
    return image
  }
  const invite = buildJoinUrl('192.168.178.31', '588c9dd6-5f5c-48c8-8eb1-f895c8f95047', '00591407', 'ab'.repeat(32))

  it('reads an invite code', () => {
    expect(decodeQrFrame(draw(invite, false))).toBe(invite)
  })

  it('reads a light-on-dark code too (#1181)', () => {
    expect(decodeQrFrame(draw(invite, true))).toBe(invite)
  })
})

describe('scanCrop (#1181)', () => {
  it('takes the centre square of a landscape frame, scaled down', () => {
    expect(scanCrop(1920, 1080, 720)).toEqual({ sx: 420, sy: 0, side: 1080, out: 720 })
  })

  it('never scales up', () => {
    expect(scanCrop(480, 640, 720)).toEqual({ sx: 0, sy: 80, side: 480, out: 480 })
  })
})

describe('buildJoinUrl', () => {
  it('embeds the host, workspace, and code as a real https:// URL', () => {
    expect(buildJoinUrl('192.168.178.158', 'band-a', '12345678')).toBe(
      'https://192.168.178.158/?ws=band-a&code=12345678',
    )
  })
})

describe('parseJoinPayload', () => {
  it('parses a buildJoinUrl URL back into its workspace/code pair and the server host', () => {
    const url = buildJoinUrl('192.168.178.158', 'band-a', '12345678')
    expect(parseJoinPayload(url)).toEqual({ workspaceId: 'band-a', code: '12345678', host: '192.168.178.158' })
  })

  it('carries the server certificate fingerprint for the native app to pin (#348)', () => {
    const fp = 'ab'.repeat(32)
    const url = buildJoinUrl('192.168.178.158', 'band-a', '12345678', fp)
    expect(url).toBe(`https://192.168.178.158/?ws=band-a&code=12345678&fp=${fp}`)
    expect(parseJoinPayload(url)).toEqual({ workspaceId: 'band-a', code: '12345678', host: '192.168.178.158', fingerprint: fp })
  })

  it('still parses the legacy plain workspaceId:code format', () => {
    expect(parseJoinPayload('band-a:12345678')).toEqual({ workspaceId: 'band-a', code: '12345678' })
  })

  it('returns null for unrelated text', () => {
    expect(parseJoinPayload('https://example.com/')).toBeNull()
    expect(parseJoinPayload('not a code at all')).toBeNull()
    expect(parseJoinPayload('')).toBeNull()
  })
})

describe('join URL with a port (#896)', () => {
  it('keeps the port through the QR round trip', () => {
    const url = buildJoinUrl('192.168.178.158:8443', 'ws-1', '12345678', 'ab')
    expect(url).toBe('https://192.168.178.158:8443/?ws=ws-1&code=12345678&fp=ab')
    expect(parseJoinPayload(url)).toEqual({ workspaceId: 'ws-1', code: '12345678', host: '192.168.178.158:8443', fingerprint: 'ab' })
  })
})
