/**
 * What the QR scanner can ask of a camera beyond the picture (focus, zoom) - only what the camera itself reports through
 * `MediaStreamTrack.getCapabilities()`. Chrome on Android reports them for many cameras, other browsers often for none; the
 * scanner then simply offers nothing extra. The DOM types do not know these fields yet, so they are named here.
 */

export interface CameraRange {
  min: number
  max: number
  step: number
}

export interface CameraFeatures {
  /** The camera can keep refocusing by itself. */
  continuousFocus: boolean
  /** The camera can focus on a point of the picture (a tap). */
  focusPoint: boolean
  /** The camera's zoom range, or null without zoom (or with a range that is no zoom, 1 to 1). */
  zoom: CameraRange | null
}

interface TrackCapabilitiesWithCamera {
  focusMode?: string[]
  pointsOfInterest?: unknown
  zoom?: Partial<CameraRange>
}

/** The extra features a camera track reports - none when the browser cannot tell. */
export function cameraFeatures(track: Pick<MediaStreamTrack, 'getCapabilities'> | null | undefined): CameraFeatures {
  let caps: TrackCapabilitiesWithCamera = {}
  try {
    caps = (track?.getCapabilities?.() ?? {}) as TrackCapabilitiesWithCamera
  } catch {
    caps = {}
  }
  const focusModes = Array.isArray(caps.focusMode) ? caps.focusMode : []
  const zoom = caps.zoom
  const hasZoom = typeof zoom?.min === 'number' && typeof zoom.max === 'number' && zoom.max > zoom.min
  return {
    continuousFocus: focusModes.includes('continuous'),
    focusPoint: caps.pointsOfInterest !== undefined && (focusModes.includes('single-shot') || focusModes.includes('continuous')),
    zoom: hasZoom ? { min: zoom.min!, max: zoom.max!, step: typeof zoom.step === 'number' && zoom.step > 0 ? zoom.step : 0.1 } : null,
  }
}

/**
 * Where a tap on the shown picture lies in the camera's frame, from 0 to 1 on both axes. The picture is shown with
 * `object-fit: cover`: scaled to fill the box and cut at two sides, so the box's middle is the frame's middle but its edges are not
 * the frame's edges.
 */
export function tapToFramePoint(
  tap: { x: number; y: number },
  box: { width: number; height: number },
  frame: { width: number; height: number },
): { x: number; y: number } {
  if (box.width <= 0 || box.height <= 0 || frame.width <= 0 || frame.height <= 0) return { x: 0.5, y: 0.5 }
  const scale = Math.max(box.width / frame.width, box.height / frame.height)
  const shownWidth = frame.width * scale
  const shownHeight = frame.height * scale
  const x = (tap.x + (shownWidth - box.width) / 2) / shownWidth
  const y = (tap.y + (shownHeight - box.height) / 2) / shownHeight
  const clamp = (v: number) => Math.min(1, Math.max(0, v))
  return { x: clamp(x), y: clamp(y) }
}
