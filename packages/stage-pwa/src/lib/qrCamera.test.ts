import { describe, expect, it } from 'vitest'
import { cameraFeatures, tapToFramePoint } from './qrCamera'

describe('what the QR scanner may ask of a camera', () => {
  it('reads focus and zoom from what the camera reports', () => {
    const track = { getCapabilities: () => ({ focusMode: ['continuous', 'single-shot'], pointsOfInterest: {}, zoom: { min: 1, max: 10, step: 0.5 } }) } as unknown as MediaStreamTrack
    expect(cameraFeatures(track)).toEqual({ continuousFocus: true, focusPoint: true, zoom: { min: 1, max: 10, step: 0.5 } })
  })

  it('offers nothing for a camera that reports nothing, a zoom of 1 to 1, or a browser without getCapabilities', () => {
    expect(cameraFeatures({ getCapabilities: () => ({}) } as unknown as MediaStreamTrack)).toEqual({ continuousFocus: false, focusPoint: false, zoom: null })
    expect(cameraFeatures({ getCapabilities: () => ({ zoom: { min: 1, max: 1 } }) } as unknown as MediaStreamTrack).zoom).toBeNull()
    expect(cameraFeatures({} as MediaStreamTrack)).toEqual({ continuousFocus: false, focusPoint: false, zoom: null })
    expect(cameraFeatures({ getCapabilities: () => { throw new Error('no') } } as unknown as MediaStreamTrack).zoom).toBeNull()
  })

  it('maps a tap on the cut picture (object-fit: cover) to the point of the camera frame', () => {
    // A 4:3 frame in a wide box: scaled to the box width, cut at top and bottom.
    const box = { width: 400, height: 200 }
    const frame = { width: 640, height: 480 }
    expect(tapToFramePoint({ x: 200, y: 100 }, box, frame)).toEqual({ x: 0.5, y: 0.5 })
    expect(tapToFramePoint({ x: 0, y: 0 }, box, frame)).toEqual({ x: 0, y: 1 / 6 })
    expect(tapToFramePoint({ x: 400, y: 200 }, box, frame)).toEqual({ x: 1, y: 5 / 6 })
    expect(tapToFramePoint({ x: 10, y: 10 }, { width: 0, height: 0 }, frame)).toEqual({ x: 0.5, y: 0.5 })
  })
})
