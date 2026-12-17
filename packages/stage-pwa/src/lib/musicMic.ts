/**
 * Microphone for listening to music (tuner, "Abgleich nach Gehör"), not for a call.
 *
 * A plain `getUserMedia({ audio: true })` asks for echo cancellation, noise suppression and
 * gain control. On Android the WebView then switches the device into communication mode
 * (MODE_IN_COMMUNICATION): the playback is routed through the voice path and gets very quiet
 * while the microphone is open (#1150, tuner on the Fire, 2026-12-15). Those filters also
 * smear the signal we want to measure (pitch, clicks). So every music microphone asks for the
 * raw signal - one place, so no caller forgets it.
 */
export const MUSIC_MIC_CONSTRAINTS = {
  audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
} as const satisfies MediaStreamConstraints

/** Opens this device's microphone with the raw-signal constraints above. */
export function openMusicMic(): Promise<MediaStream> {
  return navigator.mediaDevices.getUserMedia(MUSIC_MIC_CONSTRAINTS)
}
