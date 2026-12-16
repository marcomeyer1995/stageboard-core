import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TunerWidget } from './TunerWidget'
import { TunerConfigSchema } from './tunerConfig'

const config = TunerConfigSchema.parse({})

describe('TunerWidget microphone (#1150)', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('opens the microphone without echo cancellation, noise suppression and gain control', async () => {
    // A plain `audio: true` switches Android into communication mode and the backing track gets quiet.
    const getUserMedia = vi.fn<(c: MediaStreamConstraints) => Promise<MediaStream>>().mockRejectedValue(new Error('no mic in test'))
    vi.stubGlobal('isSecureContext', true)
    Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia }, configurable: true })

    render(<TunerWidget config={config} />)
    fireEvent.click(screen.getByRole('button', { name: 'Mikrofon aktivieren' }))

    await waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(1))
    expect(getUserMedia).toHaveBeenCalledWith({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    })
  })
})
