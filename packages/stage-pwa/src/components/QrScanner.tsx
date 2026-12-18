import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { createQrReader, scanCrop, type QrReader } from '../lib/qrCode'
import { cameraFeatures, tapToFramePoint, type CameraFeatures } from '../lib/qrCamera'
import { Icon } from './Icon'
import { Slider } from './ui'

type CameraStatus = 'idle' | 'requesting' | 'scanning' | 'denied' | 'insecure-context' | 'unsupported'

const NO_FEATURES: CameraFeatures = { continuousFocus: false, focusPoint: false, zoom: null }

/** How long the ring of a tap to focus stays on the picture. */
const FOCUS_RING_MS = 900

/**
 * The camera picture that scans a band's QR code (join screen). `onScan` gets every QR text it reads and says whether it took it - then
 * the camera stops; anything else (an unrelated QR code) is ignored and scanning goes on.
 *
 * - **Leaving the app** (another app, the home screen, the screen off): Android ends the camera for a paused app. The scanner stops it
 *   itself then and starts it again when the app is back - before, the picture stayed frozen on its last frame and the start button
 *   stayed hidden, so the camera could not be used again (Lenovo Idea Tab Pro, 2026-12-05). A camera that ends for another reason
 *   brings the start button back.
 * - **A square frame** shows where to hold the code. **Focus**: the camera keeps refocusing by itself where it can; a tap on the
 *   picture focuses on that point where the camera reports it can. **Zoom**: a slider where the camera reports a zoom range. A
 *   camera that reports neither (most desktop webcams) just shows the picture.
 *
 * The `<video>` element is always mounted (hidden by CSS), never rendered on the status: the stream is attached right after
 * `getUserMedia`, before React has committed a 'scanning' state - a video created only then would not exist yet, and the preview
 * stayed black (found live on Android).
 */
export function QrScanner({ onScan }: { onScan: (text: string) => boolean }) {
  const { t } = useTranslation('band')
  const [status, setStatus] = useState<CameraStatus>('idle')
  const [features, setFeatures] = useState<CameraFeatures>(NO_FEATURES)
  const [zoom, setZoom] = useState<number | null>(null)
  const [focusRing, setFocusRing] = useState<{ x: number; y: number } | null>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const frameRequestRef = useRef<number | null>(null)
  /** The camera ran when the app was left: start it again when the app is back. */
  const resumeRef = useRef(false)
  const onScanRef = useRef(onScan)
  /** The platform's barcode detector, or jsQR (#1181) - chosen once when the camera starts. */
  const readerRef = useRef<QrReader | null>(null)
  const platformReaderRef = useRef(false)
  onScanRef.current = onScan

  const track = (): MediaStreamTrack | null => streamRef.current?.getVideoTracks()[0] ?? null

  function stopCamera() {
    if (frameRequestRef.current !== null && frameRequestRef.current >= 0) cancelAnimationFrame(frameRequestRef.current)
    frameRequestRef.current = null
    for (const each of streamRef.current?.getTracks() ?? []) {
      each.onended = null
      each.stop()
    }
    streamRef.current = null
    if (videoRef.current) videoRef.current.srcObject = null
  }

  function scanFrame() {
    const video = videoRef.current
    const read = readerRef.current
    if (!video || !read || video.readyState !== video.HAVE_ENOUGH_DATA) {
      frameRequestRef.current = requestAnimationFrame(scanFrame)
      return
    }
    canvasRef.current ??= document.createElement('canvas')
    const canvas = canvasRef.current
    // Only the centre square is read (#1181): it holds the frame, and jsQR's time grows with the pixels.
    const crop = scanCrop(video.videoWidth, video.videoHeight, platformReaderRef.current ? 1280 : 720)
    // Sized only when the camera's size changes - setting it clears and reallocates the canvas.
    if (canvas.width !== crop.out) canvas.width = crop.out
    if (canvas.height !== crop.out) canvas.height = crop.out
    // Read back every frame: `willReadFrequently` keeps the canvas in memory instead of on the graphics chip.
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) {
      frameRequestRef.current = requestAnimationFrame(scanFrame)
      return
    }
    ctx.drawImage(video, crop.sx, crop.sy, crop.side, crop.side, 0, 0, crop.out, crop.out)
    // One read at a time: the next frame is asked for once this one is done.
    frameRequestRef.current = -1
    const stream = streamRef.current
    void read(canvas)
      .catch(() => null)
      .then((text) => {
        // Stopped (or started again) meanwhile: that camera has its own loop.
        if (streamRef.current !== stream || stream === null) return
        if (text && onScanRef.current(text)) {
          stopCamera()
          resumeRef.current = false
          setStatus('idle')
          return
        }
        frameRequestRef.current = requestAnimationFrame(scanFrame)
      })
  }

  async function startCamera() {
    if (!window.isSecureContext) {
      setStatus('insecure-context')
      return
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setStatus('unsupported')
      return
    }
    stopCamera()
    setStatus('requesting')
    try {
      // { ideal: 'environment' }, not a bare string: some Android devices don't expose a camera labeled "environment" and reject a
      // mandatory constraint outright - ideal falls back to whatever camera there is.
      // A sharp picture (#1181): without a size most cameras deliver 640x480, too coarse for the small modules of an invite code.
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } } })
      if (!readerRef.current) {
        const reader = await createQrReader()
        readerRef.current = reader.read
        platformReaderRef.current = reader.platform
      }
      streamRef.current = stream
      const video = videoRef.current
      if (video) {
        video.srcObject = stream
        await video.play()
      }
      const camera = stream.getVideoTracks()[0] ?? null
      // A camera that ends by itself (taken by another app, unplugged): the start button comes back instead of a frozen picture.
      if (camera) {
        camera.onended = () => {
          if (streamRef.current !== stream) return
          stopCamera()
          setStatus('idle')
        }
      }
      const found = cameraFeatures(camera)
      setFeatures(found)
      setZoom(found.zoom ? Math.max(found.zoom.min, Math.min(found.zoom.max, (camera?.getSettings() as { zoom?: number } | undefined)?.zoom ?? found.zoom.min)) : null)
      if (found.continuousFocus) void camera?.applyConstraints({ advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet] }).catch(() => undefined)
      setStatus('scanning')
      frameRequestRef.current = requestAnimationFrame(scanFrame)
    } catch {
      stopCamera()
      setStatus('denied')
    }
  }

  // Leaving the app ends the camera on Android; stop it ourselves and start it again when the app is back.
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        if (streamRef.current) {
          resumeRef.current = true
          stopCamera()
          setStatus('idle')
        }
      } else if (resumeRef.current) {
        resumeRef.current = false
        void startCamera()
      }
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      stopCamera()
    }
    // startCamera/stopCamera only touch refs and state setters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function focusAt(event: PointerEvent<HTMLDivElement>) {
    const video = videoRef.current
    const camera = track()
    if (!features.focusPoint || !video || !camera) return
    const box = event.currentTarget.getBoundingClientRect()
    const tap = { x: event.clientX - box.left, y: event.clientY - box.top }
    const point = tapToFramePoint(tap, { width: box.width, height: box.height }, { width: video.videoWidth, height: video.videoHeight })
    const constraint = { pointsOfInterest: [point], focusMode: 'single-shot' } as unknown as MediaTrackConstraintSet
    void camera
      .applyConstraints({ advanced: [constraint] })
      .catch(() => undefined)
      .then(() => {
        // Back to refocusing by itself once the point is sharp.
        if (features.continuousFocus) window.setTimeout(() => void camera.applyConstraints({ advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet] }).catch(() => undefined), 1500)
      })
    setFocusRing(tap)
    window.setTimeout(() => setFocusRing(null), FOCUS_RING_MS)
  }

  function changeZoom(value: number) {
    setZoom(value)
    void track()?.applyConstraints({ advanced: [{ zoom: value } as MediaTrackConstraintSet] }).catch(() => undefined)
  }

  const scanning = status === 'scanning'
  return (
    <div className="space-y-2">
      {/* Fixed height, not aspect-square: a square as wide as the device was taller than the whole screen in landscape. object-cover
          fills the box whatever the camera's aspect ratio. */}
      <div className="relative h-56 overflow-hidden rounded-container border border-line bg-surface" onPointerDown={scanning ? focusAt : undefined}>
        <video ref={videoRef} className={`h-full w-full object-cover ${scanning ? '' : 'hidden'}`} muted playsInline autoPlay />
        {scanning && (
          <div aria-hidden="true" data-testid="qr-frame" className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <div className="aspect-square h-3/4 rounded-container border-4 border-accent" />
          </div>
        )}
        {scanning && focusRing && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute size-12 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-accent"
            style={{ left: focusRing.x, top: focusRing.y }}
          />
        )}
        {!scanning && (
          <button type="button" onClick={() => void startCamera()} className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-ink-muted">
            <Icon name="camera" size="2.5rem" />
            {status === 'idle' && <span>{t('join.cameraStart')}</span>}
            {status === 'requesting' && <span>{t('join.cameraRequesting')}</span>}
            {status === 'denied' && <span className="text-sm">{t('join.cameraDenied')}</span>}
            {status === 'insecure-context' && <span className="text-sm">{t('join.cameraHttps')}</span>}
            {status === 'unsupported' && <span className="text-sm">{t('join.cameraNone')}</span>}
          </button>
        )}
      </div>
      {scanning && features.zoom && zoom !== null && (
        <Slider label={t('join.cameraZoom')} valueLabel={`${zoom.toFixed(1)}×`} value={zoom} min={features.zoom.min} max={features.zoom.max} step={features.zoom.step} onChange={changeZoom} />
      )}
      {scanning && features.focusPoint && <p className="text-ink-muted">{t('join.cameraTapToFocus')}</p>}
    </div>
  )
}
