// The mock mixer (a test add-on, shown only in builds with test add-ons): a desk that is not there. It implements the base capability `mixer` like a
// real desk's add-on does - `mixer.setLevel` and `mixer.setMute` - and keeps the levels in memory, publishing them as the desk's state (docs/36 §5a),
// so the widgets that need a mixer can be tried and tested without one. Nothing leaves the sandbox.
var LANG = 'de'
var TEXT = {
  de: { unknown: function (t) { return 'Mock Mixer: unbekannter Event-Typ „' + t + '“.' }, bad: function (t) { return t + ': Kanal, Mix oder Wert ungültig.' } },
  en: { unknown: function (t) { return 'Mock Mixer: unknown event type "' + t + '".' }, bad: function (t) { return t + ': channel, mix or value invalid.' } },
}
function say(key, p) { return (TEXT[LANG] || TEXT.en)[key](p) }
function publish(device, key, value) {
  if (device) self.postMessage({ kind: 'notify', topic: 'state', body: { device: device, key: key, value: value } })
}
function isChannel(c) { return Number.isInteger(c) && c >= 1 && c <= 999 }

function handle(type, payload, device) {
  payload = payload || {}
  if (type === 'test') return { status: 'ok' }
  if (type === 'mixer.setLevel') {
    var mix = payload.mix === undefined ? 'main' : payload.mix
    var db = Number(payload.db)
    if (!isChannel(payload.channel) || !(mix === 'main' || isChannel(mix)) || !isFinite(db)) return { status: 'error', message: say('bad', type) }
    db = Math.max(-200, Math.min(20, db))
    publish(device, 'level.' + payload.channel + '.' + mix, db)
    return { status: 'ok', data: { channel: payload.channel, mix: mix, db: db } }
  }
  if (type === 'mixer.setMute') {
    if (!(payload.channel === 'main' || isChannel(payload.channel)) || typeof payload.muted !== 'boolean') return { status: 'error', message: say('bad', type) }
    publish(device, 'mute.' + payload.channel, payload.muted)
    return { status: 'ok', data: { channel: payload.channel, muted: payload.muted } }
  }
  return { status: 'error', message: say('unknown', type) }
}

self.onmessage = function (e) {
  var m = e.data
  if (m.type === 'init') LANG = m.language === 'en' ? 'en' : 'de'
  else if (m.kind === 'request' && m.method === 'event') {
    var body = m.body || {}
    self.postMessage({ kind: 'response', id: m.id, ok: true, body: handle(String(body.type || ''), body.payload, body.device ? String(body.device) : '') })
  } else if (m.kind === 'request') self.postMessage({ kind: 'response', id: m.id, ok: false, error: { code: 'method.unknown', message: say('unknown', m.method) } })
}
