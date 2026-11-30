// The Allen & Heath CQ-18T add-on's work script (docs/36, #964): a classic script, no imports, in a sandbox. One method, `event`: a cue for the desk
// becomes NRPN, which StageBoard sends through `capability.midi-out` to the port of the CQ-18T the cue is for - the add-on names no port.
// It implements the base capability `mixer` (manifest `implements`): `mixer.setLevel` (an input's level on Main LR or on Out1-Out6, the monitor
// mixes) and `mixer.setMute` (an input or Main LR) - the same events every mixer understands, translated here.
// NRPN addresses from Allen & Heath's "CQ MIDI Protocol" (firmware V1.2.0, issue 5), transcribed in ~/Device Emulators/Allen Heath CQ18T Emulator
// (addressing.py).
//
// The desk's state, both ways (docs/36 §5a, the `mixer` state fields `level.<ch>.<mix>` and `mute.<ch>`): "the CQ transmits MIDI messages when any
// changes are made on the unit" - on its faders or in its own app - and answers a Get with the current value. `midiIn` gets what the desk sent (its
// port is the device's own, StageBoard listens on it) and publishes the values it carries; `connected` asks the desk for every value once, so a device
// that starts later shows the desk as it is; what `event` sends is published at once (the desk does not echo a value it was sent).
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
// raw 14-bit value -> dB: the same table backwards; 0 is off.
function rawToDb(raw) {
  if (raw <= 0) return -200
  for (var i = 0; i < LEVELS.length - 1; i++) {
    var lo = LEVELS[i], hi = LEVELS[i + 1]
    if (raw >= lo[1] && raw <= hi[1]) return Math.round((lo[0] + ((raw - lo[1]) / (hi[1] - lo[1])) * (hi[0] - lo[0])) * 10) / 10
  }
  return LEVELS[LEVELS.length - 1][0]
}
// An NRPN address -> the state field it is, or null for one the `mixer` vocabulary has no field for.
var AUX_BASE = (0x40 << 7) | 0x44
function fieldOf(msb, lsb) {
  if (msb === 0x00 && lsb < INPUTS) return { key: 'mute.' + (lsb + 1), kind: 'mute' }
  if (msb === 0x00 && lsb === 0x44) return { key: 'mute.main', kind: 'mute' }
  if (msb === 0x40 && lsb < INPUTS) return { key: 'level.' + (lsb + 1) + '.main', kind: 'level' }
  var offset = ((msb << 7) | lsb) - AUX_BASE
  if (offset >= 0 && offset < 12 * INPUTS && offset % 12 < OUTS) return { key: 'level.' + (Math.floor(offset / 12) + 1) + '.' + ((offset % 12) + 1), kind: 'level' }
  return null
}
// Every address the state covers - what `connected` asks the desk for.
function stateAddresses() {
  var all = [MAIN_LR_MUTE]
  for (var ch = 1; ch <= INPUTS; ch++) {
    all.push(inputMute(ch), inputLevelTo(ch, 'main'))
    for (var out = 1; out <= OUTS; out++) all.push(inputLevelTo(ch, out))
  }
  return all
}
function publish(device, key, value) {
  if (device) self.postMessage({ kind: 'notify', topic: 'state', body: { device: device, key: key, value: value } })
}

// What the desk sent, per device: an NRPN comes as four controller messages (CC99, CC98, CC6, CC38), maybe one MIDI message at a time.
var parsers = {}
function receive(device, channel, data) {
  var p = parsers[device] || (parsers[device] = { msb: -1, lsb: -1, vc: 0, status: 0 })
  var i = 0
  while (i < data.length) {
    var b = data[i]
    // Real-time bytes (clock, active sensing) may sit anywhere and keep the running status.
    if (b >= 0xf8) { i++; continue }
    if (b >= 0x80) { p.status = b; i++; continue }
    // Running status: a controller pair without its status byte.
    if ((p.status & 0xf0) !== 0xb0 || (p.status & 0x0f) !== channel - 1 || i + 1 >= data.length) { i++; continue }
    var cc = data[i], value = data[i + 1]
    i += 2
    if (cc === 99) p.msb = value
    else if (cc === 98) p.lsb = value
    else if (cc === 6) p.vc = value
    else if (cc === 38) {
      var field = p.msb >= 0 && p.lsb >= 0 ? fieldOf(p.msb, p.lsb) : null
      if (field) publish(device, field.key, field.kind === 'mute' ? value === 1 : rawToDb((p.vc << 7) | value))
    }
  }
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
function channelOf(body) {
  var channel = Number(body.midiChannel)
  return Number.isInteger(channel) && channel >= 1 && channel <= 16 ? channel : 1
}
function answer(id, result) { self.postMessage({ kind: 'response', id: id, ok: true, body: result }) }
function fail(message) { return Promise.resolve({ status: 'error', message: message }) }

function handle(id, type, payload, channel, device) {
  payload = payload || {}
  if (type === 'mixer.setLevel') {
    var input = Number(payload.channel)
    var db = Number(payload.db)
    var mix = payload.mix === undefined || payload.mix === 'main' ? 'main' : Number(payload.mix)
    if (!Number.isInteger(input) || input < 1 || input > INPUTS) return fail(say('range', { what: type, field: 'channel', range: '1-' + INPUTS }))
    if (mix !== 'main' && (!Number.isInteger(mix) || mix < 1 || mix > OUTS)) return fail(say('range', { what: type, field: 'mix', range: say('or', { a: '"main"', b: '1-' + OUTS }) }))
    if (payload.db === undefined || payload.db === null || !Number.isFinite(db)) return fail(say('missing', { what: type, field: 'db' }))
    var raw = dbToRaw(db)
    return midiOut({ bytes: nrpn(channel, inputLevelTo(input, mix), (raw >> 7) & 0x7f, raw & 0x7f), forRequest: id }).then(function () {
      publish(device, 'level.' + input + '.' + mix, rawToDb(raw))
      return { status: 'ok', data: { channel: input, mix: mix, db: db } }
    })
  }
  if (type === 'mixer.setMute') {
    var target = payload.channel
    var muted = payload.muted === true
    if (target !== 'main' && (!Number.isInteger(Number(target)) || Number(target) < 1 || Number(target) > INPUTS)) return fail(say('range', { what: type, field: 'channel', range: say('or', { a: '1-' + INPUTS, b: '"main"' }) }))
    var address = target === 'main' ? MAIN_LR_MUTE : inputMute(Number(target))
    return midiOut({ bytes: nrpn(channel, address, 0x00, muted ? 0x01 : 0x00), forRequest: id }).then(function () {
      publish(device, 'mute.' + (target === 'main' ? 'main' : Number(target)), muted)
      return { status: 'ok', data: { channel: target, muted: muted } }
    })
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
  } else if (m.kind === 'request' && m.method === 'midiIn') {
    var heard = m.body || {}
    receive(String(heard.device), channelOf(heard), Array.isArray(heard.data) ? heard.data : [])
    answer(m.id, { status: 'ok' })
  } else if (m.kind === 'request' && m.method === 'connected') {
    // A Get per address (CC99, CC98, CC96 0x7F), a few at a time - the desk answers each through `midiIn`.
    var asked = m.body || {}
    var ch = channelOf(asked)
    var status = 0xb0 | (ch - 1)
    var addresses = stateAddresses()
    var sendBatch = function (from) {
      if (from >= addresses.length) return Promise.resolve()
      var bytes = []
      addresses.slice(from, from + 8).forEach(function (a) { bytes.push(status, 99, a[0], status, 98, a[1], status, 96, 0x7f) })
      return midiOut({ bytes: bytes, forRequest: m.id }).then(function () {
        return new Promise(function (resolve) { setTimeout(resolve, 20) })
      }).then(function () { return sendBatch(from + 8) })
    }
    sendBatch(0).then(
      function () { answer(m.id, { status: 'ok', data: { asked: addresses.length } }) },
      function (err) { answer(m.id, { status: 'error', message: err.code === 'midi.no-port' ? say('gone') : say('failed', { error: err.message }) }) },
    )
  } else if (m.kind === 'request' && m.method === 'event') {
    var body = m.body || {}
    var channel = channelOf(body)
    handle(m.id, String(body.type || ''), body.payload, channel, body.device ? String(body.device) : '').then(
      function (result) { answer(m.id, result) },
      function (err) { answer(m.id, { status: 'error', message: err.code === 'midi.no-port' ? say('gone') : say('failed', { error: err.message }) }) },
    )
  } else if (m.kind === 'request') {
    self.postMessage({ kind: 'response', id: m.id, ok: false, error: { code: 'method.unknown', message: say('unknown', { type: m.method }) } })
  }
}
