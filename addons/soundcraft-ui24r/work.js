// The Soundcraft Ui24R add-on's work script (docs/32): a classic script, no imports, in a sandbox. The Ui24R has no MIDI - it speaks a plain-text
// protocol over a WebSocket (no published spec; transcribed from the community library fmalcher/soundcraft-ui via ~/Device Emulators/Soundcraft
// UI24R Emulator, docs/protocol-notes.md). StageBoard opens the connection to the desk the band set up (host and port of the device's transport) and
// grants this script that one connection while it serves a request (`capability.ws-out`); the script names no address.
//
// It implements the base capability `mixer`: `mixer.setLevel` - an input's level on the main mix (`i.<n>.mix`) or on Aux 1-10 (`i.<n>.aux.<k>.value`),
// as a fader position on the desk's own taper - and `mixer.setMute` (`i.<n>.mute`). Its state, both ways: on connecting the desk sends everything it
// holds, and every change - from anyone, this script's own included - comes back to every client; `wsIn` turns those lines into the `mixer` state.
// `tick` keeps the connection alive (`3:::ALIVE`, the reference client's 1 s cadence); a `2::` heartbeat is echoed.
var LANG = 'de'
var TEXT = {
  de: {
    range: function (p) { return p.what + ': ' + p.field + ' muss ' + p.range + ' sein.' },
    missing: function (p) { return p.what + ': ' + p.field + ' fehlt.' },
    noMainMute: function () { return 'Ui24R: Main stummschalten kann das Pult nicht über seine Schnittstelle.' },
    unknown: function (p) { return 'Ui24R: unbekannter Event-Typ „' + p.type + '“.' },
    notConnected: function () { return 'Ui24R nicht verbunden: Adresse prüfen, Pult an und im selben Netz?' },
    connected: function (p) { return 'Verbunden: ' + p.model },
    noDump: function () { return 'Ui24R verbunden, aber es hat seinen Stand (noch) nicht gesendet.' },
    failed: function (p) { return 'Ui24R: nicht gesendet: ' + p.error },
  },
  en: {
    range: function (p) { return p.what + ': ' + p.field + ' must be ' + p.range + '.' },
    missing: function (p) { return p.what + ': ' + p.field + ' is missing.' },
    noMainMute: function () { return 'Ui24R: the desk cannot mute main through its interface.' },
    unknown: function (p) { return 'Ui24R: unknown event type "' + p.type + '".' },
    notConnected: function () { return 'Ui24R not connected: check the address - is the desk on and in the same network?' },
    connected: function (p) { return 'Connected: ' + p.model },
    noDump: function () { return 'Ui24R connected, but it has not sent its state (yet).' },
    failed: function (p) { return 'Ui24R: not sent: ' + p.error },
  },
}
function say(key, params) { return (TEXT[LANG] || TEXT.en)[key](params || {}) }

var INPUTS = 24
var AUXES = 10

// The fader taper (dB <-> position 0..1): fmalcher/soundcraft-ui's curve fit of the real desk, MIT-licensed, via the emulator's curves.py.
function amplitude(v) {
  var poly = (23.90844819639692 + (-26.23877598214595 + (12.195249692570245 - 0.4878099877028098 * v) * v) * v) * v
  return (v < 0.055 ? Math.sin(28.559933214452666 * v) : 1.0) * Math.exp(poly) * 2.676529517952372e-4
}
function amplitudeSlope(v) {
  var poly = (23.90844819639692 + (-26.23877598214595 + (12.195249692570245 - 0.4878099877028098 * v) * v) * v) * v
  var slope = 23.90844819639692 + (-52.4775519642919 + (36.58574907771074 - 1.9512399508112392 * v) * v) * v
  var e = Math.exp(poly)
  if (v < 0.055) { var w = 28.559933214452666 * v; return 2.676529517952372e-4 * e * (28.559933214452666 * Math.cos(w) + Math.sin(w) * slope) }
  return 2.676529517952372e-4 * e * slope
}
function dbToFader(db) {
  if (db <= -200) return 0
  if (db >= 10) return 1
  var target = Math.pow(10, db / 20)
  var v = 0.5
  for (var i = 0; i < 20; i++) {
    var delta = (amplitude(v) - target) / amplitudeSlope(v)
    v -= delta
    if (v < 0) v = 1e-10
    if (v > 1) v = 1
    if (Math.abs(delta) < 1e-15) break
  }
  return Math.round(v * 1e11) / 1e11
}
function faderToDb(v) {
  var lin = amplitude(v)
  if (!(lin >= 1e-10)) return -200
  var db = Math.round(20 * Math.log(lin) / Math.LN10 * 10) / 10
  return Math.max(-200, Math.min(10, db || 0))
}

// A desk path -> the `mixer` state field it is, or null.
function fieldOf(path, value) {
  var m = /^i\.(\d+)\.(mix|mute)$/.exec(path)
  if (m && Number(m[1]) < INPUTS) return m[2] === 'mix' ? { key: 'level.' + (Number(m[1]) + 1) + '.main', value: faderToDb(Number(value)) } : { key: 'mute.' + (Number(m[1]) + 1), value: Number(value) === 1 }
  var a = /^i\.(\d+)\.aux\.(\d+)\.value$/.exec(path)
  if (a && Number(a[1]) < INPUTS && Number(a[2]) < AUXES) return { key: 'level.' + (Number(a[1]) + 1) + '.' + (Number(a[2]) + 1), value: faderToDb(Number(value)) }
  return null
}
function publish(device, key, value) {
  if (device) self.postMessage({ kind: 'notify', topic: 'state', body: { device: device, key: key, value: value } })
}

var waiting = {}
var nextId = 1
// What the desk last said, per device - `test` reads the model from it.
var seen = {}
function send(id, text) {
  return new Promise(function (resolve, reject) {
    var own = nextId++
    waiting[own] = { resolve: resolve, reject: reject }
    self.postMessage({ kind: 'request', id: own, method: 'capability.ws-out', body: { text: text, forRequest: id } })
  })
}
function answer(id, body) { self.postMessage({ kind: 'response', id: id, ok: true, body: body }) }
function fail(message) { return Promise.resolve({ status: 'error', message: message }) }
function failed(err) { return { status: 'error', message: err && err.code === 'ws.not-connected' ? say('notConnected') : say('failed', { error: err && err.message }) } }

function receive(id, device, frames) {
  var desk = seen[device] || (seen[device] = {})
  var replies = []
  frames.forEach(function (frame) {
    frame = String(frame)
    if (frame === '2::') { replies.push('2::'); return }
    if (frame.indexOf('3:::') !== 0) return
    frame.slice(4).split('\n').forEach(function (line) {
      var kind = line.slice(0, 4)
      if (kind !== 'SETD' && kind !== 'SETS') return
      var rest = line.slice(5)
      var sep = rest.indexOf('^')
      if (sep < 0) return
      var path = rest.slice(0, sep)
      var value = rest.slice(sep + 1)
      if (path === 'model') desk.model = value
      var field = kind === 'SETD' ? fieldOf(path, value) : null
      if (field) publish(device, field.key, field.value)
    })
  })
  return Promise.all(replies.map(function (text) { return send(id, text) }))
}

function handle(id, type, payload, device) {
  payload = payload || {}
  if (type === 'mixer.setLevel') {
    var input = Number(payload.channel)
    var mix = payload.mix === undefined || payload.mix === 'main' ? 'main' : Number(payload.mix)
    var db = Number(payload.db)
    if (!Number.isInteger(input) || input < 1 || input > INPUTS) return fail(say('range', { what: type, field: 'channel', range: '1-' + INPUTS }))
    if (mix !== 'main' && (!Number.isInteger(mix) || mix < 1 || mix > AUXES)) return fail(say('range', { what: type, field: 'mix', range: '"main" / 1-' + AUXES }))
    if (payload.db === undefined || payload.db === null || !Number.isFinite(db)) return fail(say('missing', { what: type, field: 'db' }))
    var path = mix === 'main' ? 'i.' + (input - 1) + '.mix' : 'i.' + (input - 1) + '.aux.' + (mix - 1) + '.value'
    var position = dbToFader(db)
    return send(id, '3:::SETD^' + path + '^' + position).then(function () {
      publish(device, 'level.' + input + '.' + mix, faderToDb(position))
      return { status: 'ok', data: { channel: input, mix: mix, db: db } }
    }, failed)
  }
  if (type === 'mixer.setMute') {
    if (payload.channel === 'main') return fail(say('noMainMute'))
    var channel = Number(payload.channel)
    if (!Number.isInteger(channel) || channel < 1 || channel > INPUTS) return fail(say('range', { what: type, field: 'channel', range: '1-' + INPUTS }))
    var muted = payload.muted === true
    return send(id, '3:::SETD^i.' + (channel - 1) + '.mute^' + (muted ? 1 : 0)).then(function () {
      publish(device, 'mute.' + channel, muted)
      return { status: 'ok', data: { channel: channel, muted: muted } }
    }, failed)
  }
  // "Testen": nothing is sent - whether the connected desk has said who it is (the model of its state dump).
  if (type === 'test') {
    var model = (seen[device] || {}).model
    return Promise.resolve(model ? { status: 'ok', message: say('connected', { model: model }) } : { status: 'error', message: say('noDump') })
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
  } else if (m.kind === 'request') {
    var body = m.body || {}
    var device = body.device ? String(body.device) : ''
    var done = function (result) { answer(m.id, result) }
    if (m.method === 'wsIn') receive(m.id, device, Array.isArray(body.frames) ? body.frames : []).then(function () { done({ status: 'ok' }) }, function (err) { done(failed(err)) })
    else if (m.method === 'connected') { seen[device] = {}; done({ status: 'ok' }) }
    else if (m.method === 'tick') send(m.id, '3:::ALIVE').then(function () { done({ status: 'ok' }) }, function (err) { done(failed(err)) })
    else if (m.method === 'event') handle(m.id, String(body.type || ''), body.payload, device).then(done, function (err) { done(failed(err)) })
    else self.postMessage({ kind: 'response', id: m.id, ok: false, error: { code: 'method.unknown', message: say('unknown', { type: m.method }) } })
  }
}
