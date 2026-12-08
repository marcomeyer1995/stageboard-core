#!/usr/bin/env node
// What a device really plays, recorded inside the app's native output (native_output.cpp,
// "Capture") - no microphone, no cable: the frames AAudio or the own USB driver get, bit for bit.
// Android app with the native output on; the dev app (debug build, for run-as).
//
//   node tools/audio-capture/capture.mjs rec <device> <seconds> <out.wav> [--split]
//       records from now on; --split: left the pipe (the WebView's mix), right the engine core
//   node tools/audio-capture/capture.mjs levels <file.wav> [windowS=0.5]
//       level per window and side, dBFS
//   node tools/audio-capture/capture.mjs pitch <reference.wav[:L|R]> <other.wav[:L|R]> [side=mix]
//       how much higher/lower `other` sounds than `reference` (frequency ratio) - 1.00 = same pitch
//   node tools/audio-capture/capture.mjs selftest
//
// Pitch compares the average spectra of the two recordings on a log-frequency axis, so the two need
// the same music (the same section), not the same timing: a slowed loop with the pitch kept reads
// 1.00, one played slower by resampling reads its speed (0.75 at 75 %).

import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { connectPage, evaluate, within } from '../lib/cdp.mjs'
import { appOf, forwardApp, pickDevices } from '../lib/devices.mjs'

const [cmd, ...args] = process.argv.slice(2)

// ---------- WAV ----------

/** Float or 16-bit PCM WAV → { rate, channels: Float32Array[] }. */
export function readWav(buf) {
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') throw new Error('not a WAV file')
  let pos = 12
  let fmt = null
  while (pos + 8 <= buf.length) {
    const id = buf.toString('ascii', pos, pos + 4)
    const size = buf.readUInt32LE(pos + 4)
    const body = pos + 8
    if (id === 'fmt ') fmt = { format: buf.readUInt16LE(body), channels: buf.readUInt16LE(body + 2), rate: buf.readUInt32LE(body + 4), bits: buf.readUInt16LE(body + 14) }
    if (id === 'data') {
      if (!fmt) throw new Error('data before fmt')
      const bytes = fmt.bits / 8
      const frames = Math.floor(Math.min(size, buf.length - body) / (bytes * fmt.channels))
      const channels = Array.from({ length: fmt.channels }, () => new Float32Array(frames))
      for (let i = 0; i < frames; i++)
        for (let c = 0; c < fmt.channels; c++) {
          const at = body + (i * fmt.channels + c) * bytes
          channels[c][i] = fmt.format === 3 ? buf.readFloatLE(at) : buf.readInt16LE(at) / 32768
        }
      return { rate: fmt.rate, channels }
    }
    pos = body + size + (size % 2)
  }
  throw new Error('no data chunk')
}

/** 32-bit float WAV from channels. */
export function wavOf(rate, channels) {
  const frames = channels[0].length
  const n = channels.length
  const buf = Buffer.alloc(44 + frames * n * 4)
  buf.write('RIFF', 0, 'ascii')
  buf.writeUInt32LE(36 + frames * n * 4, 4)
  buf.write('WAVEfmt ', 8, 'ascii')
  buf.writeUInt32LE(16, 16)
  buf.writeUInt16LE(3, 20)
  buf.writeUInt16LE(n, 22)
  buf.writeUInt32LE(rate, 24)
  buf.writeUInt32LE(rate * n * 4, 28)
  buf.writeUInt16LE(n * 4, 32)
  buf.writeUInt16LE(32, 34)
  buf.write('data', 36, 'ascii')
  buf.writeUInt32LE(frames * n * 4, 40)
  for (let i = 0; i < frames; i++) for (let c = 0; c < n; c++) buf.writeFloatLE(channels[c][i], 44 + (i * n + c) * 4)
  return buf
}

// ---------- analysis ----------

const db = (x) => (x > 0 ? 20 * Math.log10(x) : -Infinity)

/** Level (RMS, dBFS) per window and channel. */
export function levels({ rate, channels }, windowS = 0.5) {
  const size = Math.max(1, Math.round(windowS * rate))
  const out = []
  for (let start = 0; start + size <= channels[0].length; start += size) {
    const row = { atS: start / rate }
    channels.forEach((ch, c) => {
      let sum = 0
      for (let i = start; i < start + size; i++) sum += ch[i] * ch[i]
      row[c === 0 ? 'L' : c === 1 ? 'R' : `c${c}`] = db(Math.sqrt(sum / size))
    })
    out.push(row)
  }
  return out
}

/** In-place radix-2 FFT (re, im of length 2^k). */
function fft(re, im) {
  const n = re.length
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) {
      ;[re[i], re[j]] = [re[j], re[i]]
      ;[im[i], im[j]] = [im[j], im[i]]
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len
    const wr = Math.cos(ang)
    const wi = Math.sin(ang)
    for (let i = 0; i < n; i += len) {
      let cr = 1
      let ci = 0
      for (let k = 0; k < len / 2; k++) {
        const a = i + k
        const b = a + len / 2
        const tr = re[b] * cr - im[b] * ci
        const ti = re[b] * ci + im[b] * cr
        re[b] = re[a] - tr
        im[b] = im[a] - ti
        re[a] += tr
        im[a] += ti
        const nr = cr * wr - ci * wi
        ci = cr * wi + ci * wr
        cr = nr
      }
    }
  }
}

const FFT_N = 8192
const LOW_HZ = 80
const OCTAVES = 6 // 80 Hz .. 5120 Hz
const PER_OCTAVE = 96 // 12.5 cents per bin

/** The recording's average spectrum on a log-frequency axis (log magnitude, mean removed). */
export function logSpectrum(signal, rate) {
  const bins = new Float64Array(OCTAVES * PER_OCTAVE)
  const re = new Float64Array(FFT_N)
  const im = new Float64Array(FFT_N)
  const power = new Float64Array(FFT_N / 2)
  let frames = 0
  for (let start = 0; start + FFT_N <= signal.length; start += FFT_N / 2) {
    for (let i = 0; i < FFT_N; i++) {
      re[i] = signal[start + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (FFT_N - 1)))
      im[i] = 0
    }
    fft(re, im)
    for (let k = 0; k < FFT_N / 2; k++) power[k] += re[k] * re[k] + im[k] * im[k]
    frames++
  }
  if (frames === 0) throw new Error('recording too short')
  for (let b = 0; b < bins.length; b++) {
    // Each log bin reads the power spectrum at its centre frequency (linear interpolation).
    const hz = LOW_HZ * Math.pow(2, (b + 0.5) / PER_OCTAVE)
    const k = (hz * FFT_N) / rate
    const k0 = Math.floor(k)
    const p = power[k0] * (1 - (k - k0)) + power[k0 + 1] * (k - k0)
    bins[b] = Math.log(p / frames + 1e-20)
  }
  const mean = bins.reduce((a, b) => a + b, 0) / bins.length
  for (let b = 0; b < bins.length; b++) bins[b] -= mean
  return bins
}

/** Frequency ratio of `other` against `reference` (1 = same pitch), with the correlation at the best shift. */
export function pitchRatio(reference, other, rate) {
  const a = logSpectrum(reference, rate)
  const b = logSpectrum(other, rate)
  const range = PER_OCTAVE // ±1 octave
  const score = (shift) => {
    let sum = 0
    let na = 0
    let nb = 0
    for (let i = range; i < a.length - range; i++) {
      const x = a[i]
      const y = b[i + shift]
      sum += x * y
      na += x * x
      nb += y * y
    }
    return sum / Math.sqrt(na * nb)
  }
  let best = 0
  let bestScore = -Infinity
  const scores = new Map()
  for (let s = -range; s <= range; s++) {
    const v = score(s)
    scores.set(s, v)
    if (v > bestScore) {
      bestScore = v
      best = s
    }
  }
  // Parabola through the best shift and its neighbours: finer than one bin.
  const l = scores.get(best - 1) ?? bestScore
  const r = scores.get(best + 1) ?? bestScore
  const denom = l - 2 * bestScore + r
  const fine = denom !== 0 ? best + (0.5 * (l - r)) / denom : best
  return { ratio: Math.pow(2, fine / PER_OCTAVE), correlation: bestScore, sameCorrelation: scores.get(0) }
}

const mono = ({ channels }) => {
  if (channels.length === 1) return channels[0]
  const out = new Float32Array(channels[0].length)
  for (let i = 0; i < out.length; i++) out[i] = (channels[0][i] + channels[1][i]) / 2
  return out
}
const sideOf = (wav, side) => (side === 'L' ? wav.channels[0] : side === 'R' ? (wav.channels[1] ?? wav.channels[0]) : mono(wav))

// ---------- device ----------

async function record(name, seconds, out, split) {
  const [d] = pickDevices([name])
  const fwd = forwardApp(d)
  if (fwd.error) throw new Error(fwd.error)
  const page = await connectPage(d.port)
  try {
    const state = await within(10000, evaluate(page, 'window.__sbNativeOutput?.state().state ?? null'))
    if (state !== 'on') throw new Error(`native output is ${JSON.stringify(state)} on ${name} - the capture needs it on`)
    const started = await within(10000, evaluate(page, `window.__sbNativeOutput.captureStart(${Number(seconds)}, ${split}).then(() => 'ok', (e) => String(e))`))
    if (started !== 'ok') throw new Error(`captureStart: ${started}`)
    await new Promise((r) => setTimeout(r, Number(seconds) * 1000 + 300))
    const saved = await within(30000, evaluate(page, 'window.__sbNativeOutput.captureSave()'))
    if (!saved || saved.error) throw new Error(`captureSave: ${JSON.stringify(saved)}`)
    const wav = execFileSync('adb', ['-s', d.serial, 'exec-out', 'run-as', appOf(d), 'cat', 'files/capture.wav'], { maxBuffer: 1 << 30 })
    writeFileSync(out, wav)
    console.log(JSON.stringify({ out, ...saved, seconds: saved.frames / saved.rate }))
  } finally {
    page.close()
  }
}

// ---------- selftest ----------

function selftest() {
  const rate = 48000
  const seconds = 4
  const tone = (freqs, speed) => {
    const out = new Float32Array(rate * seconds)
    let seed = 1
    for (let i = 0; i < out.length; i++) {
      const t = i / rate
      let v = 0
      freqs.forEach((f, n) => (v += Math.sin(2 * Math.PI * f * speed * t) / (n + 1)))
      seed = (seed * 1103515245 + 12345) & 0x7fffffff
      out[i] = 0.2 * v + 0.01 * (seed / 0x7fffffff - 0.5)
    }
    return out
  }
  const chord = [196, 247, 294, 392, 494, 587, 784, 988, 1175]
  const checks = []
  const same = pitchRatio(tone(chord, 1), tone(chord, 1), rate).ratio
  checks.push(['same pitch → 1.00', same, Math.abs(same - 1) < 0.005])
  const slow = pitchRatio(tone(chord, 1), tone(chord, 0.75), rate).ratio
  checks.push(['resampled to 75 % → 0.75', slow, Math.abs(slow - 0.75) < 0.005])
  const fast = pitchRatio(tone(chord, 1), tone(chord, 1.1), rate).ratio
  checks.push(['110 % → 1.10', fast, Math.abs(fast - 1.1) < 0.005])
  const half = new Float32Array(rate)
  half.fill(0.5)
  const lv = levels({ rate, channels: [half, new Float32Array(rate)] }, 1)[0]
  checks.push(['DC 0.5 → -6.02 dBFS', lv.L, Math.abs(lv.L - db(0.5)) < 0.01])
  const back = readWav(wavOf(rate, [half.subarray(0, 100), half.subarray(0, 100)]))
  checks.push(['WAV round trip', back.channels[1][99], back.channels[1][99] === 0.5])
  for (const [what, value, ok] of checks) console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}: ${typeof value === 'number' ? value.toFixed(4) : value}`)
  const failed = checks.some(([, , ok]) => !ok)
  console.log(failed ? 'SELFTEST FAILED' : 'SELFTEST OK')
  if (failed) process.exitCode = 1
}

// ---------- main ----------

if (cmd === 'rec') {
  const [name, seconds, out] = args
  if (!name || !seconds || !out) throw new Error('rec <device> <seconds> <out.wav> [--split]')
  await record(name, seconds, out, args.includes('--split'))
} else if (cmd === 'levels') {
  const [file, windowS = '0.5'] = args
  for (const row of levels(readWav(readFileSync(file)), Number(windowS)))
    console.log(`${row.atS.toFixed(1).padStart(7)} s   L ${row.L.toFixed(1).padStart(7)} dB   R ${(row.R ?? row.L).toFixed(1).padStart(7)} dB`)
} else if (cmd === 'pitch') {
  // `file.wav:L` takes one side of that file (a split capture: L the pipe, R the engine).
  const [reference, other, side = 'mix'] = args
  const open = (spec) => {
    const [file, own] = /:(L|R|mix)$/.test(spec) ? [spec.slice(0, spec.lastIndexOf(':')), spec.slice(spec.lastIndexOf(':') + 1)] : [spec, side]
    return { wav: readWav(readFileSync(file)), side: own }
  }
  const a = open(reference)
  const b = open(other)
  if (a.wav.rate !== b.wav.rate) throw new Error(`rates differ: ${a.wav.rate} vs ${b.wav.rate}`)
  const r = pitchRatio(sideOf(a.wav, a.side), sideOf(b.wav, b.side), a.wav.rate)
  const cents = 1200 * Math.log2(r.ratio)
  console.log(JSON.stringify({ ratio: Number(r.ratio.toFixed(4)), cents: Math.round(cents), correlation: Number(r.correlation.toFixed(3)), correlationAtSamePitch: Number(r.sameCorrelation.toFixed(3)) }))
} else if (cmd === 'selftest') {
  selftest()
} else {
  console.log('rec <device> <seconds> <out.wav> [--split] | levels <file.wav> [windowS] | pitch <ref.wav> <other.wav> [L|R|mix] | selftest')
  process.exitCode = 2
}
