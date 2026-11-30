// The Allen & Heath CQ-18T add-on's work script (docs/36, #964): a classic script, no imports, in a sandbox. One method, `event`: a cue for the desk
// becomes NRPN, which StageBoard sends through `capability.midi-out` to the port of the CQ-18T the cue is for - the add-on names no port.
// It implements the base capability `mixer` (manifest `implements`): `mixer.setLevel` (an input's level on Main LR or on Out1-Out6, the monitor
// mixes) and `mixer.setMute` (an input or Main LR) - the same events every mixer understands, translated here.
// NRPN addresses from Allen & Heath's "CQ MIDI Protocol" (firmware V1.2.0, issue 5), transcribed in ~/Device Emulators/Allen Heath CQ18T Emulator
// (addressing.py). Its NRPN is not read back into cues, so there is no `decode`.
var LANG = 'de'
var TEXT = {
  de: {
    range: function (p) { return p.what + ': ' + p.field + ' muss ' + p.range + ' sein.' },
    missing: function (p) { return p.what + ': ' + p.field + ' fehlt.' },
    querySent: function () { return 'Get-Anfrage für Ip1-Mute gesendet.' },
    unknown: function (p) { return 'CQ-18T: unbekannter Event-Typ „' + p.type + '“.' },
    gone: function () { return 'CQ-18T nicht erreichbar: nicht angeschlossen oder ausgeschaltet.' },
    failed: function (p) { return 'CQ-18T: MIDI nicht gesendet: ' + p.error },
    or: function (p) { return p.a + ' oder ' + p.b },
  },
  en: {
    range: function (p) { return p.what + ': ' + p.field + ' must be ' + p.range + '.' },
    missing: function (p) { return p.what + ': ' + p.field + ' is missing.' },
    querySent: function () { return 'Get request for Ip1 mute sent.' },
    unknown: function (p) { return 'CQ-18T: unknown event type "' + p.type + '".' },
    gone: function () { return 'CQ-18T not reachable: not plugged in or switched off.' },
    failed: function (p) { return 'CQ-18T: MIDI not sent: ' + p.error },
    or: function (p) { return p.a + ' or ' + p.b },
  },
}
function say(key, params) { return (TEXT[LANG] || TEXT.en)[key](params || {}) }

var INPUTS = 16
var OUTS = 6
var MAIN_LR_MUTE = [0x00, 0x44]
function inputMute(channel) { return [0x00, channel - 1] } // Ip1..Ip16 -> LSB 0x00..0x0F
// An input's level on Main LR: (0x40, Ip-1). On OutN: 12 addresses per input from (0x40, 0x44) on, one per Out - so Ip12 to Out1 is (0x41, 0x48).
function inputLevelTo(channel, mix) {
  if (mix === 'main') return [0x40, channel - 1]
  var raw = ((0x40 << 7) | 0x44) + 12 * (channel - 1) + (mix - 1)
  return [(raw >> 7) & 0x7f, raw & 0x7f]
}

// dB -> 14-bit raw value: the protocol gives a table of points on its audio taper, not a formula - interpolated between them (as the emulator's
// curves.py does). Right for "about this dB", not bit-exact.
var LEVELS = [
  [-200, 0x0000], [-89, 0x00c0], [-85, 0x0100], [-80, 0x0140], [-75, 0x01c0], [-70, 0x0200], [-65, 0x0280], [-60, 0x0300], [-55, 0x0380],
  [-50, 0x0400], [-45, 0x0600], [-40, 0x07c0], [-38, 0x0940], [-36, 0x0ac0], [-35, 0x0b80], [-34, 0x0c80], [-33, 0x0d40], [-32, 0x0e00],
  [-31, 0x0ec0], [-30, 0x0f80], [-29, 0x1040], [-28, 0x1100], [-27, 0x11c0], [-26, 0x1280], [-25, 0x1340], [-24, 0x1440], [-23, 0x1500],
  [-22, 0x15c0], [-21, 0x1680], [-20, 0x1740], [-19, 0x1800], [-18, 0x18c0], [-17, 0x1980], [-16, 0x1a40], [-15, 0x1b00], [-14, 0x1c00],
  [-13, 0x1cc0], [-12, 0x1d80], [-11, 0x1e40], [-10, 0x1f00], [-9, 0x20c0], [-8, 0x2240], [-7, 0x2400], [-6, 0x2580], [-5, 0x2740],
  [-4, 0x2940], [-3, 0x2b40], [-2, 0x2d00], [-1, 0x2f00], [0, 0x3100], [1, 0x32c0], [2, 0x3480], [3, 0x3640], [4, 0x3800], [5, 0x39c0],
  [6, 0x3ac0], [7, 0x3c00], [8, 0x3d40], [9, 0x3e80], [10, 0x3fc0],
]
function dbToRaw(db) {
  var clamped = Math.max(LEVELS[0][0], Math.min(LEVELS[LEVELS.length - 1][0], db))
  for (var i = 0; i < LEVELS.length - 1; i++) {
    var lo = LEVELS[i], hi = LEVELS[i + 1]
    if (clamped >= lo[0] && clamped <= hi[0]) return hi[0] === lo[0] ? lo[1] : Math.round(lo[1] + ((clamped - lo[0]) / (hi[0] - lo[0])) * (hi[1] - lo[1]))
  }
  return LEVELS[LEVELS.length - 1][1]
}
function nrpn(channel, address, dataMsb, dataLsb) {
  var status = 0xb0 | ((channel - 1) & 0x0f)
  return [status, 99, address[0], status, 98, address[1], status, 6, dataMsb, status, 38, dataLsb]
}

var waiting = {}
var nextId = 1
function midiOut(body) {
  return new Promise(function (resolve, reject) {
    var id = nextId++
    waiting[id] = { resolve: resolve, reject: reject }
    self.postMessage({ kind: 'request', id: id, method: 'capability.midi-out', body: body })
  })
}
function answer(id, result) { self.postMessage({ kind: 'response', id: id, ok: true, body: result }) }
function fail(message) { return Promise.resolve({ status: 'error', message: message }) }

function handle(id, type, payload, channel) {
  payload = payload || {}
  if (type === 'mixer.setLevel') {
    var input = Number(payload.channel)
    var db = Number(payload.db)
    var mix = payload.mix === undefined || payload.mix === 'main' ? 'main' : Number(payload.mix)
    if (!Number.isInteger(input) || input < 1 || input > INPUTS) return fail(say('range', { what: type, field: 'channel', range: '1-' + INPUTS }))
    if (mix !== 'main' && (!Number.isInteger(mix) || mix < 1 || mix > OUTS)) return fail(say('range', { what: type, field: 'mix', range: say('or', { a: '"main"', b: '1-' + OUTS }) }))
    if (payload.db === undefined || payload.db === null || !Number.isFinite(db)) return fail(say('missing', { what: type, field: 'db' }))
    var raw = dbToRaw(db)
    return midiOut({ bytes: nrpn(channel, inputLevelTo(input, mix), (raw >> 7) & 0x7f, raw & 0x7f), forRequest: id }).then(function () { return { status: 'ok', data: { channel: input, mix: mix, db: db } } })
  }
  if (type === 'mixer.setMute') {
    var target = payload.channel
    var muted = payload.muted === true
    if (target !== 'main' && (!Number.isInteger(Number(target)) || Number(target) < 1 || Number(target) > INPUTS)) return fail(say('range', { what: type, field: 'channel', range: say('or', { a: '1-' + INPUTS, b: '"main"' }) }))
    var address = target === 'main' ? MAIN_LR_MUTE : inputMute(Number(target))
    return midiOut({ bytes: nrpn(channel, address, 0x00, muted ? 0x01 : 0x00), forRequest: id }).then(function () { return { status: 'ok', data: { channel: target, muted: muted } } })
  }
  // "Testen": a read-only NRPN Get of Ip1's mute (CC96 = 0x7F after the address) - never a set: a mixer's test must not touch a live channel.
  if (type === 'test') {
    var status = 0xb0 | ((channel - 1) & 0x0f)
    return midiOut({ bytes: nrpn(channel, inputMute(1), 0, 0).concat([status, 96, 0x7f]), forRequest: id }).then(function () { return { status: 'ok', message: say('querySent') } })
  }
  return fail(say('unknown', { type: type }))
}

self.onmessage = function (e) {
  var m = e.data
  if (m.type === 'init') {
    LANG = m.language === 'en' ? 'en' : 'de'
  } else if (m.kind === 'response') {
    var w = waiting[m.id]
    delete waiting[m.id]
    if (w) {
      if (m.ok) w.resolve(m.body)
      else { var err = new Error(m.error.message); err.code = m.error.code; w.reject(err) }
    }
  } else if (m.kind === 'request' && m.method === 'event') {
    var body = m.body || {}
    var channel = Number(body.midiChannel)
    if (!Number.isInteger(channel) || channel < 1 || channel > 16) channel = 1
    handle(m.id, String(body.type || ''), body.payload, channel).then(
      function (result) { answer(m.id, result) },
      function (err) { answer(m.id, { status: 'error', message: err.code === 'midi.no-port' ? say('gone') : say('failed', { error: err.message }) }) },
    )
  } else if (m.kind === 'request') {
    self.postMessage({ kind: 'response', id: m.id, ok: false, error: { code: 'method.unknown', message: say('unknown', { type: m.method }) } })
  }
}
