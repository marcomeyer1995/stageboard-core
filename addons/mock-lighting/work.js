// The mock lighting (a test add-on, shown only in builds with test add-ons): a light desk that is not there. It implements the base capability
// `lighting` - `lighting.scene { scene }` - and the light calibration's flash and dark (docs/21), and publishes the last scene as its device's state
// (`scene`, docs/36 §5a), so the light widgets can be tried and tested without a light. As a `show-control` device it takes any ad-hoc cue (strobe,
// blackout ...) and publishes it as `lastCue`. Nothing leaves the sandbox.
var LANG = 'de'
var TEXT = {
  de: { unknown: function (t) { return 'Mock Lighting: unbekannter Event-Typ „' + t + '“.' }, noScene: function () { return 'lighting.scene: scene fehlt.' } },
  en: { unknown: function (t) { return 'Mock Lighting: unknown event type "' + t + '".' }, noScene: function () { return 'lighting.scene: scene is missing.' } },
}
function say(key, p) { return (TEXT[LANG] || TEXT.en)[key](p) }
function publish(device, key, value) {
  if (device) self.postMessage({ kind: 'notify', topic: 'state', body: { device: device, key: key, value: value } })
}

function handle(type, payload, device) {
  payload = payload || {}
  if (type === 'test') return { status: 'ok' }
  if (type === 'lighting.scene') {
    if (typeof payload.scene !== 'string' || payload.scene === '' || payload.scene.length > 100) return { status: 'error', message: say('noScene') }
    publish(device, 'scene', payload.scene)
    return { status: 'ok', data: { scene: payload.scene } }
  }
  if (type === 'calibration.flash' || type === 'calibration.dark') {
    publish(device, 'scene', type === 'calibration.flash' ? 'full' : 'dark')
    return { status: 'ok' }
  }
  // An ad-hoc show cue (strobe, blackout, ...): a show-control device takes any.
  if (type !== '' && type.length <= 100) {
    publish(device, 'lastCue', type)
    return { status: 'ok', data: { cue: type } }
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
