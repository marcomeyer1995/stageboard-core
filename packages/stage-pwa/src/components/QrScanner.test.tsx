import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { QrScanner } from './QrScanner'

/** A camera track as Android hands it out: stoppable, with what it reports it can do. */
function fakeTrack(capabilities: Record<string, unknown> = {}) {
  const track = {
    kind: 'video',
    stopped: false,
    onended: null as null | (() => void),
    constraints: [] as unknown[],
    stop: vi.fn(() => {
      track.stopped = true
    }),
    getCapabilities: () => capabilities,
    getSettings: () => ({}),
    applyConstraints: vi.fn(async (c: unknown) => void track.constraints.push(c)),
  }
  return track
}

function fakeStream(track: ReturnType<typeof fakeTrack>) {
  return { getTracks: () => [track], getVideoTracks: () => [track] } as unknown as MediaStream
}

let tracks: ReturnType<typeof fakeTrack>[]
let capabilities: Record<string, unknown>
const getUserMedia = vi.fn(async () => {
  const track = fakeTrack(capabilities)
  tracks.push(track)
  return fakeStream(track)
})

function setVisibility(state: 'hidden' | 'visible') {
  Object.defineProperty(document, 'visibilityState', { value: state, configurable: true })
  document.dispatchEvent(new Event('visibilitychange'))
}

async function startScanning() {
  render(<QrScanner onScan={() => false} />)
  await act(async () => {
    fireEvent.click(screen.getByRole('button'))
  })
}

beforeEach(() => {
  tracks = []
  capabilities = {}
  getUserMedia.mockClear()
  Object.defineProperty(window, 'isSecureContext', { value: true, configurable: true })
  Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia }, configurable: true })
  // jsdom has no media playback (and accepts only a real MediaStream as srcObject) and no animation frames worth running here.
  Object.defineProperty(HTMLMediaElement.prototype, 'srcObject', { set() {}, get: () => null, configurable: true })
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
  vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(1)
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => undefined)
})

afterEach(() => {
  setVisibility('visible')
  vi.restoreAllMocks()
})

describe('QrScanner - leaving the app and coming back (Lenovo Idea Tab Pro, 2026-12-05)', () => {
  it('stops the camera when the app is left and starts a new one when it is back - never a frozen picture', async () => {
    await startScanning()
    expect(getUserMedia).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId('qr-frame')).toBeTruthy()

    await act(async () => setVisibility('hidden'))
    expect(tracks[0]!.stopped).toBe(true)

    await act(async () => setVisibility('visible'))
    expect(getUserMedia).toHaveBeenCalledTimes(2)
    expect(tracks[1]!.stopped).toBe(false)
    expect(screen.getByTestId('qr-frame')).toBeTruthy()
  })

  it('does not start the camera on coming back when it was not running', async () => {
    render(<QrScanner onScan={() => false} />)
    await act(async () => setVisibility('hidden'))
    await act(async () => setVisibility('visible'))
    expect(getUserMedia).not.toHaveBeenCalled()
  })

  it('brings the start button back when the camera ends by itself, and starts again with a tap', async () => {
    await startScanning()
    await act(async () => tracks[0]!.onended?.())
    expect(screen.queryByTestId('qr-frame')).toBeNull()
    await act(async () => {
      fireEvent.click(screen.getByRole('button'))
    })
    expect(getUserMedia).toHaveBeenCalledTimes(2)
  })

  it('stops the camera when the join screen closes', async () => {
    const view = render(<QrScanner onScan={() => false} />)
    await act(async () => {
      fireEvent.click(screen.getByRole('button'))
    })
    view.unmount()
    expect(tracks[0]!.stopped).toBe(true)
  })
})

describe('QrScanner - frame, focus, zoom', () => {
  it('shows only the picture and the frame for a camera that reports no focus or zoom', async () => {
    await startScanning()
    expect(screen.getByTestId('qr-frame')).toBeTruthy()
    expect(screen.queryByRole('slider')).toBeNull()
    expect(screen.queryByText(/scharf|focus/i)).toBeNull()
  })

  it('asks for continuous focus, offers tap to focus and a zoom slider where the camera reports them', async () => {
    capabilities = { focusMode: ['continuous', 'single-shot'], pointsOfInterest: {}, zoom: { min: 1, max: 8, step: 0.1 } }
    await startScanning()
    expect(tracks[0]!.constraints).toContainEqual({ advanced: [{ focusMode: 'continuous' }] })
    expect(screen.getByText(/scharf|focus/i)).toBeTruthy()
    const slider = screen.getByRole('slider') as HTMLInputElement
    expect(slider.min).toBe('1')
    expect(slider.max).toBe('8')
    await act(async () => {
      fireEvent.change(slider, { target: { value: '3' } })
    })
    expect(tracks[0]!.constraints).toContainEqual({ advanced: [{ zoom: 3 }] })
  })
})
