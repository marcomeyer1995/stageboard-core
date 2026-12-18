# 32 – Add-ons: the interface and the contract

For people who write an add-on for StageBoard: a mixer, a lighting desk, an effects unit, an importer, a tool. It says **what an add-on may do and how it talks to StageBoard**. Every section says whether it is **built** or only **planned** - do not program against "planned". The markers were checked against the code on 2026-12-08 (#772).

This document joins the former docs/32 (the add-on interface) and docs/36 (the add-on contract, approved by Marco on 2026-11-20, #964) into one English text (#772, language rule #785). Decision records keep their dates.

Principle (docs/01 §1): StageBoard is a small core; everything else is an add-on from its own GitHub repository, put together by a band for its gear. The app ships without third-party add-ons; whoever installs one decides and answers for it.

## 1. What an add-on is

### 1a. Two kinds (Marco, 2026-11-10)

| Kind | For | Runs | Safety |
|---|---|---|---|
| **JS add-on** (the normal case) | everything that can be written in TypeScript/JavaScript: devices over MIDI/OSC/network, UI, importers, services | the same on every device - laptop, Android host, browser, tablet - in a **sandbox** | sees only what its manifest declares and the band allows |
| **Native helper** | what needs a library in another language: YouTube (Java/Python), stem separation (Python/Demucs), speech (Piper) | one program per platform: a program on a laptop/PC, its own app package on Android | its own process and the operating system's sandbox; gets only what StageBoard hands it |

An add-on can have both: a JS part inside StageBoard and a helper the JS part asks for. The manifest says which helper each platform needs; where it is missing, StageBoard says so instead of failing (graceful degradation, docs/07) - in the Add-ons tab and at the host on the stage map (#769, §10).

Why a native helper is **its own process or app package** and is not loaded into StageBoard: foreign native code would run with all of StageBoard's rights (band data, logins, microphone) - a signature only says *who* wrote it; a helper that crashes takes no gig with it; anyone can build one without StageBoard's signing key, under their own licence and with their own updates.

### 1b. Goals and non-goals of the contract (2026-11-20)

**Goals.** (1) A developer adds a device, a service or a piece of UI without touching StageBoard. (2) The sandbox is *the* boundary: an add-on gets exactly the capabilities the band confirmed, nothing else, and StageBoard enforces them - not the add-on's good manners. (3) The core knows nothing of any add-on's service (no UG format, no YouTube rules, no add-on-specific texts). (4) One small contract, versioned, checkable by a test kit.

**Non-goals.** Add-ons that run code in the app's page (never); a drawing surface (§9e, later).

## 2. The shape of an add-on – *built*

An add-on is a **manifest** plus up to two **sandboxed scripts** (classic scripts without imports):

| Part | Runs | Does |
|---|---|---|
| **view script** (`viewFile`) | on **every device that shows the add-on**, in a Worker of its own | turns state into UI descriptions (§9), reacts to the person's actions, can call methods |
| **work script** (`workFile`) | on **any device that satisfies `runsOn`** (§3), in a sandbox of its own - a Worker in the app, a Node process with Node's permission model (`--permission`: only its own file readable, nothing writable, no program start, no environment) on a laptop | answers methods, runs jobs, drives hardware, publishes device state |

UI logic runs in the **viewer's** sandbox (fast, offline, no round trip per click); work runs **where it can**. The two talk only through StageBoard, as messages (§5).

**There is no server.** Where a work script runs is decided by `runsOn` (platform, cores, memory) and the helpers it needs (§10), not by a role of the device. A host reports per add-on whether it can run it (`GET /host/capabilities`; a tablet host answers for every host add-on of the app, #769).

**A built-in add-on is a folder** `addons/<id>/` at the repository root: `manifest.json`, `work.js`, and `view.js` for add-ons with UI. The folder, the manifest and the band's installation carry the same `id`. `node-host/src/addons/addonMethods.ts` loads the folders on a laptop host; the app has its add-on registry (`stage-pwa/src/lib/addonUi/addonRegistry.ts`). Every call goes through one boundary (`callMethod` in sync-host: input and answer are checked against the manifest).

**One list, one contract (2026-11-30).** An add-on from a repository (§13) runs exactly like a built-in one: the host keeps a checked copy of each installed version (`<STATE_DIR>/addons/<id>/<version>/`, `pluginSync.ts` keeps the list current) - same sandbox, same methods, one plug-in per capability, one job runner. The app loads the manifest, work and view script of an installed repository add-on from the host (`/addons/<id>/<version>/…`, also `stageboard-addon.json`). A repository add-on with the id of a built-in one is not installed - one id, one add-on. Code of an add-on comes only from the host's checked copy and always runs in the sandbox; the old ways (`clientSource`, a page-level `ClientPluginModule`, the #757 `client.js` sandbox, `clientFile`/`jobsFile`) are removed.

## 3. The manifest – *built*

The manifest is `manifest.json` in an add-on's folder, or `stageboard-addon.json` in a release (§13b) - the same format (`AddonManifestSchema` in `shared-types`; a release adds `files`). An installed add-on is a document of the band (`PluginInstallation`, `shared-types/src/pluginInstallation.ts`) that replicates to every device and the host like all band data; it carries what the installation copies from the manifest, not the code.

| Field | Meaning |
|---|---|
| `id`, `name`, `version` | unique id (`kemper-profiler`), display name, SemVer |
| `apiVersion` | version of this interface the manifest is written for (§12); absent = 1 |
| `protocol` | version of the message contract (§5, `ADDON_CONTRACT_VERSION`, today 3); absent = 2 |
| `runtime` | `device` (runs on the devices), `host` (needs a host), `both` |
| `capabilities` | what it can do - the vocabulary widgets ask for (§4) |
| `implements` | base capabilities whose fixed vocabulary it understands (`mixer`, `lighting`, §4b) |
| `transports` | the ways it can reach a device and the settings each needs (e.g. `usb-midi` needs `midiOutputId`); the values per device live elsewhere (`DeviceTransportConfig`) |
| `hardwareIds` | marks to recognise connected gear (MIDI port name, USB ids) without loading code |
| `discoveryTrigger` | how device discovery asks the musician to show the device ("press a key") when two alike are present |
| `timing` | per capability: timing class, whether it honours `scheduledAt` itself, known latency, calibration (§7, docs/21) |
| `permissions` | what it may ask the world for (§6); confirmed by the admin at install |
| `helpers` | native helpers per platform (§10) |
| `viewFile`, `workFile` | its scripts (§2) |
| `runsOn` | what the work script needs: `platforms` (`win32`, `linux`, `darwin`, `android`), `minCpuCores`, `minMemoryMb`; absent = anywhere |
| `model` | the gear's model for the stage map: ports, routing, whether it sounds, its signal (§8f) |
| `contributes` | methods, jobs, devices, cue commands, UI slots, settings schema (below) |
| `midiDevice`, `wsDevice` | it drives a MIDI device / a network device over a WebSocket (§8) |
| `lookup` | it answers `/lookup/<id>/…` (`requiresInstall`: only for a band that installed it) |
| `asyncJobType` | the background job type it works on (`audio-import`, `stem-separation`, `opus-convert`) |
| `legalRisk` | left out of a sale build (#546) |
| `changes`, `minStageBoard` | what is new (shown with an update), oldest StageBoard it runs on |

The band's installation adds `enabled`, `installedAt` and `settings` (the band's settings for it, free-form; the add-on checks its part itself and falls back to its defaults - never crash).

**`contributes`** (VS Code's "contribution points"):

```jsonc
{
  "id": "youtube-download", "version": "1.2.0", "protocol": 3,
  "viewFile": "view.js", "workFile": "work.js",
  "runsOn": { "minMemoryMb": 512 },
  "permissions": ["http:www.youtube.com", "helper:yt-dlp", "audio-store"],
  "contributes": {
    "methods":  { "search": { "in": {…schema…}, "out": {…schema…}, "timeoutMs": 30000, "callableByDevices": true }, "import": { … } },
    "jobs":     { "youtube-extract": { "input": {…}, "needs": { "helper": "yt-dlp" } } },
    "devices":  [ … §8 … ],
    "commands": { … §8d … },
    "ui":       [ { "slot": "song-editor.track-source", "id": "yt", "title": "From YouTube", "icon": "youtube" } ],
    "settings": { …schema… }
  }
}
```

- **Everything an add-on contributes is declared**, with a schema (JSON schema). StageBoard validates *at the boundary*, both ways: an add-on never receives a malformed request and cannot return a malformed answer. The core never looks inside.
- A method is reachable from other devices over the network (`POST /addons/:id/methods/:method`) only with `callableByDevices: true`; all others answer 403 `method.not-callable`.
- `contributes` is **additive across versions**: a newer protocol may add kinds of contribution; an older StageBoard keeps unknown kinds aside (`parseContributes`) and says "needs a newer StageBoard" instead of failing.

## 4. Capabilities – *built*

### 4a. The vocabulary

A capability is a free name (`CapabilityId`, a string) - the link between add-on and UI: the add-on says what it can do, a widget what it needs. When it is missing, the widget goes into its disabled state instead of crashing (core principle 2).

StageBoard's own (`CAPABILITIES` in `shared-types/src/capability.ts`): `mixer`, `lighting`, `show-control`, `midi-input`, `audio-playback`, `click-track`, `backup`, `audio-analysis`, `midi-clock`, `midi-controller`, `speech-synthesis`, `stem-separation`, `section-announcements`, `chord-import`, `video-download`. An add-on may bring its own; a specific device gets **its own** capability instead of a general one (`kemper-profiler`, not `mixer`), so two devices of one kind work side by side.

**The catalogue lists add-ons only (2026-11-30).** What StageBoard does itself is not installed like an add-on: MIDI input, beat detection, MIDI clock, MIDI controllers, OSC input and the section announcements are always there (`stage-pwa/src/lib/platformFeatures.ts`, as providers of their capabilities). One is used when a device is set up for it; the announcements are switched in the band settings. The catalogue holds only add-ons with their own folder and manifest, plus the mock mixer and mock lighting in dev builds. An add-on that drives gear is listed like any other (#871).

### 4b. Base capabilities: `implements` (2026-11-30)

StageBoard's own widgets speak a small fixed vocabulary per **base capability** (`shared-types/src/baseCapabilities.ts`), not a device's own:

| Base capability | Events |
|---|---|
| `mixer` | `mixer.setLevel { channel, mix: 'main' \| n, db }` - an input's level on the main mix or on monitor mix *n* (an in-ear mix); `mixer.setMute { channel \| 'main', muted }` |
| `lighting` | `lighting.scene { scene }` - `full`, `dim`, `chase`, `color-change` |

A device add-on keeps its own capability (`cq18t-control`: everything only that desk can do) and declares `"implements": ["mixer"]`. Its `event` method then understands the base events and translates them itself; StageBoard sends them unchanged. A widget that needs `mixer` takes a device of any capability that serves it (`capabilitiesServing`), and the cue editor offers a device the commands of every base capability its add-on implements - one spelling per action, no `cq18t.setLevel` beside `mixer.setLevel`. Like an interface in a class hierarchy: the add-on promises the base events; how it does them is its own business.

Widgets reach a base capability through one hook (`useBaseCapability`): it picks the device that serves it and sends the base event there - on this device, on another through the host's relay, or to the plug-in on a host - naming the device (`logicalDeviceId`). A base capability an enabled add-on implements counts as offered, so the widget that needs it is shown. The state side is in §8b.

## 5. Messages: one envelope – *built*

All traffic between StageBoard and an add-on's scripts is one envelope (`shared-types/src/addonContract.ts`) with four kinds, each with an `id` and a schema-checked `body`:

| Kind | Direction | Meaning |
|---|---|---|
| `request` / `response` | either | ask something, get one answer or an error |
| `notify` | either | one-way, no answer (`progress`, `log`, `health`, `state`) |
| `subscribe` / `update` | StageBoard → add-on | a stream of values (device input, band state the add-on may see) |
| `ui-set` / `ui-action` | add-on ↔ StageBoard | §9 |

Before anything else the script gets `init` (the band's `settings`, the app's `language`).

- A **method call** is a `request` whose `method` the manifest declared.
- A **job** is a long method whose progress and result live in the band's job document (`asyncJob.ts`) so every device sees it; which device takes it is decided by its capabilities (`sync-host/jobQueue.ts`). The general type is `audio-import` (an add-on fetches audio, the core makes a track of it) - the core knows no service.
- A **capability request** (§6) is a `request` *from* the add-on that StageBoard answers by doing it: `capability.http`, `capability.udp`, `capability.midi-out`, `capability.ws-out`, `capability.helper`.

Errors are `{ code, message, params? }`: `code` is stable and machine-readable (what the app branches on), `message` the add-on's own text in the language it got in `init`. The core adds no words of its own for an add-on's domain.

Stem separation and speech run **only** through their add-ons (Marco, 2026-11-21); the core keeps what belongs to the engine (cache, queue, trimming silence for speech, the recipe steps for stems) and the device's program the helper starts (Demucs, Piper).

## 6. Permissions and the sandbox

### 6a. What an add-on may ask for – *built, except where marked*

The add-on never touches a socket, a file or a program. It **asks** StageBoard with a capability request; StageBoard checks the manifest's `permissions` (shown to the admin before installing, like Android permissions, and confirmed there) and does it - or answers `permission.denied` (`node-host/src/addons/capabilities.ts` on a laptop; the app's work host on a tablet).

| Permission | The add-on asks for | Enforced by |
|---|---|---|
| `http:<origin>` | a request to exactly that origin; the answer is read as it arrives and cut at 8 MB, no streaming | StageBoard performs it - an add-on gets no `fetch` |
| `osc:<host:port>` / UDP | one datagram | StageBoard sends. An OSC device's target comes from the device's own settings: StageBoard grants that one target **for the one call** it hands over (`grants`, honoured only for the request the add-on is serving) |
| `midi-out:<port pattern>` | bytes out, optionally waiting for a reply (`expectReply: { prefix, timeoutMs }` - StageBoard listens *before* sending; the MG-30 identity handshake needs it) | the page owns WebMIDI, Workers have none; on a laptop host StageBoard sends through the machine's own ports (`node-host/nativeMidi.ts`) to the port it grants for the one cue. The add-on names no port. Latency of one message hop: 1-2 ms (MG-30 emulator) |
| `midi-in:<port pattern>` | a stream in | built as the `midiIn` method of a MIDI device add-on (§8c); not as a stream on a Node host |
| `ws-out:<device>` | text frames to a network device | the connection StageBoard opened for that device (§8c) |
| `helper:<id>` | run the device's declared helper (yt-dlp, Demucs, Piper, Chrome) | StageBoard starts it in a work folder (§10) |
| `audio-store`, `songs:read`, `songs:write` | the band's tracks / songs through methods, never as paths or a database | *declared and confirmed at install; not yet mediated as capabilities* - today only the core's own job path (`audio-import`) writes tracks |
| `state:publish`, `state:read:<scope>` | §8 | *planned as permissions*; device state is published through the device contract today |

Never, for any add-on: logins, keys, accounts, device passwords, other bands.

### 6b. What the sandbox itself guarantees

The add-on has no file, no program, no environment and no network of its own; everything above goes through StageBoard. On Node that is `--permission` plus not handing out `fetch`; in the app it is a Worker. Honest limits:

- **Node:** the permission model does not stop sockets, so "no `fetch` in the sandbox" is a convention of the runner; a hostile add-on that escapes the `vm` context could still open one - until `http` is mediated at the process boundary (`--allow-net` once Node has it, or a runner without a network namespace on Linux).
- **Browser Worker:** a Worker holds the network in its global scope (`fetch`, `XMLHttpRequest`, `WebSocket`, `importScripts`). `workerGuard.ts` removes those from the global and every prototype above it before the add-on's code runs, in every Worker of the app. It is a **guard, not a wall**: a dynamic `import('https://…')` is the language and stays. What closes it is a Content-Security-Policy of the page, which StageBoard does not set yet - the honest statement is "no network API is handed to an add-on in the app", not "it cannot reach the network".

**Review of 2026-11-21** (an independent pass, by hand): fixed - the `ug-page` helper refused `tabs.ultimate-guitar.com`; the method route handed every declared method to anyone on the network (now `callableByDevices`); `http` checked size only by `content-length` (now as it arrives); a job message to a view script was not an envelope (now a `notify`); a start that throws was remembered for good; a view script could put unbounded labels into a replicated job document (now bounded, `queueRequestProblem`); the `udp-send` helper sent anywhere (deleted, replaced by the per-call grant above). **Open:** a view script may call its declared methods without a rate limit.

## 7. Events and time – *built*

StageBoard sends a device add-on events (`ShowControlEvent`, `shared-types/src/plugin.ts`) - from timeline cues, actions (pedals, MIDI controllers, buttons, docs/23) and the show flow - to its `event` method:

```ts
{ type: 'preset.load', payload: { rig: 3 }, scheduledAt: 1762790400123, logicalDeviceId: 'kemper-marco' }
```

- `type` and `payload` are the add-on's own command set (or a base capability's, §4b); StageBoard passes them through.
- `scheduledAt`: band time (ms) at which it should take effect - ahead-of-time dispatch (docs/00 §4). An add-on that honours it itself (e.g. with MIDI timestamps) says so (`timing[].honoursScheduledAt`); otherwise StageBoard waits until then and calls. The add-on does not decide *when*, it turns the event into bytes.
- `logicalDeviceId`: which device, when the band has two of a kind.

The answer: `status: 'ok' | 'error'`, a message as a code with parameters (`messageCode`, `messageParams` - the device translates, docs/03), optional `data`.

**Timing classes** (`timing[]`, docs/21): `sample` (±2 ms, audio), `realtime` (±10 ms, click-near devices, light on the beat), `soft` (±100 ms, preset changes), `none` (whenever it arrives). Plus the known latency and how to measure it (light, sound, MIDI return path or camera sensor) - StageBoard sends that much earlier.

## 8. Devices and their state – *built*

### 8a. Devices and state

A **device add-on** (lighting desk, effects unit, mixer) contributes:

```jsonc
"devices": [{ "kind": "qlc-plus", "title": "QLC+", "transport": "network-osc",
  "state": { "scene": { "type": "enum", "values": ["a","b"] }, "level": { "type": "number", "min": 0, "max": 1 } },
  "commands": { "setScene": { "in": { … } } } }]
```

The work script `notify`s `state` patches (`{ device, key, value }`); StageBoard keeps the **latest value per key per device** in the band's live channel (docs/25, #962) so every device sees it, and the UI binds to it (§9). A command is a method; the show-control gateway keeps its timing (§7). A tablet sends what its add-ons publish to the host (`POST /workspaces/<band>/device-state`, checked against the add-on's fields), which shares it with the band. OSC is the proof on a laptop host.

### 8b. State of a base capability, both ways

A base capability also fixes the device's state fields, so a widget reads every desk alike: `mixer` has `level.<channel>.<mix>` (dB, -200 = off) and `mute.<channel>` / `mute.main` (`MIXER_STATE`, `baseStateField`). An add-on that implements it publishes them without declaring them; the host checks them like declared ones (`stateFieldLookup`).

### 8c. MIDI and network devices

- **MIDI device** (`midiDevice: true`): it declares `midiIn { device, data, midiChannel }` - StageBoard listens on the input of the device's port (on the tablet it is plugged into, `useAddonDeviceInputs`, or on a host, `hostDeviceInputs.ts`) and gathers the bytes for 10 ms - and `connected { device, midiChannel }`, called when the port appears, with that output granted, so the add-on can ask for the device's whole state. Example: the CQ-18T sends every change made on the desk or in its app as NRPN and answers a Get; its add-on publishes those, asks for all 129 values on `connected`, and publishes what StageBoard sent at once (the desk does not echo it).
- **Network device** (`wsDevice: true`, 2026-12-01): StageBoard opens `ws://<host>:<port>/` from the device's transport (never an address the add-on names) on the device it is routed to - a tablet (`deviceSockets.ts`) or a host (`hostDeviceInputs.ts`) - hands every frame to `wsIn { device, frames }` (gathered for 20 ms), calls `connected` when it opens and `tick` every second while it is open, and grants that one connection (`capability.ws-out { text }`) for each of those calls and for a cue's `event`. Not connected: the cue says so. Example: the Soundcraft Ui24R (`addons/soundcraft-ui24r`) implements `mixer` on the desk's own fader taper.

### 8d. Cue commands (`contributes.commands`, 2026-12-01)

What a device can be told from a cue - the cue editor's dialog and the cue's text - comes from the add-on's manifest, not from a list in the core (`shared-types/src/cueCommands.ts`):

```jsonc
"commands": { "kemper.selectRig": {
  "label": { "de": "Rig wählen", "en": "Select rig" },
  "fields": [ { "key": "performance", "label": "Performance", "kind": "choice", "options": [{ "value": 0, "label": "1" }, …] },
              { "key": "slot", "label": "Slot", "kind": "int", "min": 1, "max": 5 } ],
  "describe": "Performance {performance}, Slot {slot}", "stateKey": "rig" } }
```

Field kinds: `int` (`min`/`max`), `number` (`step`, `unit`), `choice` (fixed `options`), `bool` (`shown`: its words in the cue's text), `text` (`pattern`, `invalid`, `optional`). A label is one text or one per language. In `describe`, `{key}` is the value as the musician reads it; `stateKey` uses the raw values. The core keeps only the base capabilities' commands and `click.extend`.

### 8e. Test add-ons

The mock mixer and mock lighting (`addons/mock-mixer`, `addons/mock-lighting`, dev builds only) are add-ons like any other: their own capability, `implements: ["mixer"]` / `["lighting"]`, an `event` method that keeps the state in memory and publishes it. A device add-on with an `event` method but no port gets its cues as they are - on a tablet (`addonEventTranslator`) and on a host (`plugins/addonPlugin.ts`) - so the core has no fixed mixer or light of its own.

The in-ear widget ("Mein Monitor-Mix") reads its mix from the stage map (docs/31, `myMonitorMix`) and binds to the desk's `mixer` state.

### 8f. Device model (`model`, #741 step A4) – *format built (#1173), on the map (#1174), model switch and the device models planned*

A device add-on may bring what its gear looks like on the stage map (docs/31 §6 step 4, §7). It is a top-level `model` section of the manifest (`DeviceModelSchema`, `shared-types/src/addonDeviceModel.ts`), checked when the manifest is read:

```jsonc
"model": {
  "name": "Kemper Profiler Player",            // optional; absent: the add-on's name
  "kind": "amp-modeller",                      // an equipment kind of the map (docs/31)
  "sounds": true,                              // it makes sound the audience/performers hear; default false
  "ports": [                                   // the map's own port model (#739): connector, signals, direction, channels, pins, parts
    { "id": "usb",  "name": "USB",      "connector": "usb-b",    "signals": ["usb-audio", "midi"], "direction": "both" },
    { "id": "main", "name": "Main out", "connector": "jack-6.3", "signals": ["audio"], "direction": "out", "pins": 2 },
    { "id": "midi", "name": "MIDI In",  "connector": "din5",     "signals": ["midi"], "direction": "in" }
  ],
  "routing": { "mode": "free", "default": [ … ] },   // fixed or free, starting from default; absent/null: the gear only listens
  "signal": { "name": "Kemper", "capability": "midi-output" }   // the Logical Device that belongs to it
}
```

- **Ports, routing and `sounds` are the map's own types** (`PortSchema`, `RoutingSchema`), so a model is copied onto the map as it is. Rules checked: at least one port, port ids unique, a `fixed` routing has a non-empty `default`, and every `default` crosspoint that names a port names one of the model's ports.
- **`sounds`, in plain words:** does the device make sound that the audience or the performers hear - an amp, modeller or synth: yes; a controller, footswitch or MIDI box: no. The map uses it to follow a signal: MIDI that reaches a `sounds` device and is routed in its matrix to an audio output goes on as sound (so the signal check and the live layer see the cue end up as sound at the PA or the in-ears); at a device that does not sound, MIDI stays MIDI and ends there. Default false.
- **`signal`**: the signal (Logical Device) the gear brings. `name` absent: the model's name; `capability` absent: the add-on's first capability.
- **No `model`: nothing changes** - the add-on has no model of its own, a map stays readable as today (ports are copied into the map).
- **On the map (#1174):** the installation keeps `model` like the rest of the manifest. In "Ausrüstung hinzufügen" the list offers, after the generic models, the model of every installed, enabled add-on that has one (`equipmentModelOfAddon`: model id and `pluginId` are the add-on's id; an add-on's model of the same id replaces a generic one). The equipment is made as for any model - ports, routing and `sounds` are copied onto it, so the map stays readable when the add-on is gone. **Every box gets its own signal** (`signalToCreate`, the box keeps its id in `signalId`): two Kemper on the map are two signals, "Kemper" and "Kemper 2" (the name is `signal.name`, else the model's name, numbered by the smallest free number; capability checked against the add-on's `capabilities`), so two columns in a matrix, routed apart. A box shows only its own signal; taking the box off the map ("Löschen") removes its signal and its crosspoints in every matrix. **Nothing is routed** - the band ticks the signal in a matrix itself (docs/31 §7a).
- **`signal.capability` is checked against the add-on's `capabilities`** where the signal is made (`deviceModelSignal`; `deviceModelProblems` names the mismatch): a signal whose capability the add-on cannot serve is not made. It is not a rule of the manifest schema, which has to stay extendable by the release manifest.
- **Planned:** switching a model keeps connections where the new model has a port of the same kind, and the models for Kemper Player, CQ-18T, MG-30 and RC-500 (#1175).

## 9. UI contributions – *built (option A)*

### 9a. A description, not code

The view script answers with a **tree of StageBoard's own building blocks**; the app renders it with the components of docs/15 §6 (`components/ui/`), so themes, touch sizes, keyboard handling and accessibility apply. The add-on has no DOM, no markup, no styles, no access to the page. Vocabulary, validator and limits: `shared-types/src/addonUi.ts`; renderer and slot host: `stage-pwa/src/lib/addonUi/`.

| Node | Component | Notes |
|---|---|---|
| `section`, `card`, `stack`, `row` | `Section`, `Card`, `Layout` | layout, no free sizing - the app decides spacing |
| `text` (`body`, `hint`, `title`, `error`) | typography roles | **plain text only**, never HTML/Markdown |
| `field`, `textarea`, `select`, `slider`, `switch`, `segmented`, `chips`, `checkRow` | `Field`, … | value in, `change` action out |
| `button` (`primary`, `secondary`, `danger`, `quiet`), `iconButton` | `Button`, `IconButton` | `action: "id"` |
| `list`, `listRow` (title, subtitle, leading image, trailing, `action`) | `ListRow` | e.g. the YouTube hit list |
| `image` | thumbnail | **only** from an `http:` origin the add-on declared; the **app** loads it; size is a role (`thumb`, `cover`), not pixels |
| `progress`, `badge`, `statusDot` | `Badge`, `StatusDot` | bound to a job or a state value |
| `dialog` (size S/M/L) | `Dialog` | a slot may open one |
| `bind` | – | `{ bind: "job:abc.progress" }` / `{ bind: "state:qlc-1.scene" }` instead of a literal: the app keeps it live without a round trip to the add-on |

### 9b. Interaction and limits

The person acts → the app sends `ui-action { slot, action, value }` to the view script → it answers with a new `ui-set` for that slot (a full tree, replaced; the app diffs). **Limits** (`UI_LIMITS`): depth ≤ 8, ≤ 500 nodes, ≤ 64 KB per tree, ≤ 10 `ui-set` per second per slot. Anything outside the vocabulary is rejected (`ui.unknown-node`) and shown in the add-on's health line (§11).

### 9c. Slots

The places an add-on may fill; each defines what the app hands in and what the add-on may do:

| Slot | Where | Context in | May |
|---|---|---|---|
| `song-editor.track-source` | "+ Add track" in the song editor | the song/variant | return a tree for its dialog; start a job - the finished track appears through StageBoard's job → track path |
| `song-editor.track-action` | an action on one track's row | the song, the track, whether it has stems | show a tree; `core.queueStemSeparation` |
| `song-editor.panel`, `song-editor.sidebar` | a tab / the side of the editor | the song | show a tree |
| `device.panel` | a device's page on the stage map | the device and its state | bind to state; send commands |
| `settings.section` | band/device settings | the add-on's settings | edit its own `settings` |
| `lookup.source` | the song-import dialog | the query | a result list; the chosen result becomes ChordPro/metadata via a method |
| `toolbar.action` | a quiet button | the current view | start a method |

Only the core defines slots and building blocks (decided 2026-11-20): a new slot or block is a StageBoard change, shipped with its component and its accessibility. The view script runs only where someone looks - not on a host.

### 9d. Worked example: YouTube, with no YouTube in the core

- The manifest contributes slot `song-editor.track-source` ("From YouTube"), methods `search`, `import`, job `youtube-extract`, permissions `http:www.youtube.com`, `helper:yt-dlp`, `audio-store`.
- **View script:** on open returns `dialog{ field(query), button(Search) }`; on `search` calls method `search` and returns a `list` of `listRow{ image(thumb), title, subtitle: "4:12" }`; on `pick` calls `import`, which queues the job, and returns `row{ text, progress{ bind: "job:<id>.progress" } }`.
- **Work script** (where `yt-dlp` exists - a laptop's program or the Android helper app, §10): all YouTube rules (links, size limit, the words for errors) live here.
- The core provides only: the slot, the dialog, the rows, the job document, and "audio arrives → append a track (converted to Opus)".

### 9e. Later – option C: a drawing surface

A node `surface { w, h }` would give the add-on an `OffscreenCanvas` of fixed size in its own Worker (2D only), plus pointer events as messages - for what a description cannot say (a waveform, a meter bridge). Built **when a real add-on cannot be written with §9a**, not before.

## 10. Native helpers

### 10a. The line protocol – *built*

A helper is a program per platform. StageBoard runs it with arguments and reads its output - the same line protocol on every platform:

```
PROGRESS 0.42
RESULT {"files":[{"key":"drums","file":"drums.opus"}]}
```

- `PROGRESS <0..1>` any number of times; `RESULT <json>` once, last; failure: exit code ≠ 0, the reason in the error output (last lines).
- Files go into a work folder StageBoard chooses and cleans up afterwards. Audio is always **Ogg Opus** (docs/30 §8h).
- Built this way: stem separation (`node-host/scripts/stem_separate.py`); `yt-dlp` has its own format, which StageBoard translates.

### 10b. Laptop/PC – *built for the built-in add-ons*

A program on the host (`yt-dlp`, Python with Demucs, Piper, Chrome); the host reports per add-on whether it can run it (`GET /host/capabilities`).

### 10c. Android: a helper app – *built, first example YouTube*

- A **separate app package** beside StageBoard, without a launcher icon. It offers a bound service with the actions `de.stageboard.helper` (shared by all - since Android 11 StageBoard sees other apps only through a declared action) and `de.stageboard.helper.<add-on-id>`, plus the meta-data `de.stageboard.addon` = add-on id and `de.stageboard.apiVersion`. StageBoard finds it through the package manager (`NativeHelperPlugin.java`).
- The same messages as the line protocol, over an Android `Messenger`: request with arguments → progress → result; files as file descriptors, never through shared folders.
- The helper checks that the caller is StageBoard (the calling package's signature); StageBoard checks the package against the certificate fingerprints in the manifest.
- **Install from StageBoard** (#764): the release names the APK (`helpers.android.apk`, an asset of the same release); StageBoard downloads it from the host's copy, checks package, signing certificate and version code **before** Android's installer opens, and refuses anything else (`helper.apkWrongPackage`, `helper.apkUntrusted`, `helper.apkTooOld`). It offers this in the Add-ons tab and, on a tablet host, at the host on the stage map. Updates the same way. The button at an add-on's "helper missing" message is still open (#764).
- The app sees the helper like a laptop's program: the add-on asks `yt-dlp search <text>` / `yt-dlp download <url>` and gets the same answer shape (`stage-pwa/src/lib/addonWork/appHelpers.ts`).

In the manifest (`HelpersSchema`; `certSha256` is a list so a key change does not break; StageBoard reads the trust list only from here, never from code):

```jsonc
"helpers": {
  "desktop": { "program": "yt-dlp", "minVersion": "2026.08.19" },
  "android": { "package": "de.stageboard.helper.youtube", "minVersionCode": 1, "certSha256": ["…"], "apk": "helper.apk" }
}
```

## 11. Health, messages, settings – *built*

- **Health** (`pluginHealth.ts`): `online` / `offline` / `error` + message, from the device that runs the add-on. Without a report for 15 s it counts as offline - an add-on reports regularly. Where the host cannot run an add-on at all, the Add-ons tab says so with what it lacks instead of "no heartbeat"; on a tablet host, what the app runs itself shows as running on the tablet (#769).
- **Messages** to musicians are a code plus parameters, not finished text: the device translates (docs/03, #679).
- **Settings** of the band in `settings`, replicated; the add-on checks them with its own schema and takes its default for anything unknown.

## 12. Versions and the test kit

- **`apiVersion`** – *built* (#756): the version of this interface (`ADDON_API_VERSION`, today 1). Small extensions stay compatible; when something breaks it rises, and StageBoard does not load an add-on of a too old or too new version but shows it as "does not fit this StageBoard version" (the host through health `error` with code `plugin.apiVersion`, a device for its own add-ons the same).
- **`protocol`** – *built*: the message contract (§5, `ADDON_CONTRACT_VERSION`, today 3). StageBoard runs every protocol it knows and says so when it does not.
- **Conformance kit** – *planned* (`packages/addon-kit`, later published): types generated from the schemas, a local harness that runs a view/work script in the real sandbox with a fake band, a recorder of every message, and the hostile-add-on tests as a regression suite for the boundary.

## 13. Distribution: one repository per add-on (#852, decisions by Marco on 2026-11-14)

### 13a. Decisions

| Question | Decision |
|---|---|
| Repositories | **one repository per add-on** (as HACS does for Home Assistant), also for StageBoard's own add-ons |
| Scope | **per band**: the band's add-on sources and lists live in its database, like everything else of the band |
| Who | **only the admin** installs, updates, removes and manages sources and lists |
| Finding | **suggestion lists** in the Add-ons tab plus **"Aus Repository installieren"** (a GitHub address, also by QR code) |
| Suggestion list | a repository that names recommended add-on repositories (like the HACS default list). StageBoard's own is always read; developers ask to be added, Marco decides. A band can add more lists (2026-12-03, #1035) |
| Before installing | the add-on's **permissions** (§6), the **publisher** with a **warning if unknown**, **download size and exact source** (repository, release), **where it runs** (devices / host / needs a helper) |
| Updates | the host checks regularly and shows "Update verfügbar (v1.2 → v1.3)" with the changes; installed only **when the admin confirms**, **never during a gig** |
| Failure | the installed version **stays**: the host keeps its files, it keeps running when the repository disappears, and a broken update can be **rolled back** |
| StageBoard's own add-ons | the **important ones are preinstalled** in every new band, the rest loaded when needed. Which ones is open; proposal: section announcements, speech (Piper), MIDI clock |

### 13b. An add-on repository

A GitHub repository whose **releases** are the versions. The latest release that is not a pre-release is the current version; its tag is the version (`v1.3.0` → `1.3.0`, SemVer).

- **`stageboard-addon.json`** in each release, as a release asset (a version's manifest never changes afterwards): the manifest of §3, plus
  - `files`: every file of this version with its **SHA-256** and size (work script, view script, helper APK, assets). Each `name` is an asset of the same release - a plain file name, no folders.
  - `changes`, `minStageBoard` (§3).
- The **publisher** is the repository owner (`github.com/<owner>/<repo>`). It is "known" when it is StageBoard's own or on a suggestion list, otherwise "unknown" and the warning shows. A future signature (as F-Droid has) can replace this.

### 13c. A suggestion list (#1035)

A GitHub repository with `stageboard-addons.json` on its default branch: `{ "name": "…", "addons": [{ "repository": "github.com/<owner>/<repo>" }, …] }` (`AddonListSchema`). It only points to add-on repositories; each stays one add-on. StageBoard's own list is `marcomeyer1995/stageboard-addons`.

### 13d. In the band and on the host

- **`addon-sources:<id>`** documents: repository URL, installed version, versions kept (for rollback), last checked, "publisher confirmed" (the admin accepted the warning once).
- **`addon-lists:<id>`** documents: the band's own suggestion lists.
- The **host** downloads a version's files once, checks every SHA-256, keeps them under `<STATE_DIR>/addons/<id>/<version>/` and serves them (`GET /addons/:id/:version/:file`) - devices load from the host, never from GitHub, also offline. It keeps the current and the previous version. Without a host (Solo) the device is meant to do the same in its own storage (*planned*).

### 13e. Flows

1. **From the catalogue:** Add-ons tab → the catalogue (search; filter by helper app) → "Ansehen" → the details (permissions, publisher, size, source, where it runs; the warning when unknown) → "Installieren" → the host downloads and checks → the add-on appears like a built-in one.
2. **From an address:** the same, after typing (or later scanning, #1041) the address. An address that is not an add-on repository gets a clear message.
3. **Update:** a newer version → "Update verfügbar" with `changes` and **new permissions highlighted**; the admin confirms; devices switch at the next idle moment.
4. **Rollback:** "Vorige Version" switches back to the kept copy, no download.
5. **Repository gone / no internet:** the add-on keeps running from the host's copy; the source shows "nicht erreichbar seit …".
6. **New band:** the preinstalled set comes with the app, updated from their repositories like any other.

### 13f. What is built

1. *Built (2026-11-17):* manifest and release layout (`AddonReleaseManifestSchema`, `AddonSourceSchema` in `shared-types/src/addonRelease.ts`).
2. *Built:* the host part (`node-host/src/addons/addonStore.ts`): read the latest release, check the manifest (schema, version = tag, `apiVersion`, every file present), download, check each SHA-256, keep two versions; routes `POST /workspaces/:id/addons/preview` and `…/install` (admin only). A tablet host refuses them (it does not run repository add-ons yet).
3. *Built:* install from an address with the details and the warning (`RepositoryAddonInstall.tsx`).
4. *Built (2026-12-03, #1035):* suggestion lists and the catalogue (`POST /workspaces/:id/addons/catalog`, `node-host/src/addons/addonCatalog.ts`, answers kept an hour - GitHub allows 60 calls an hour without a token); search over installed, built-in and catalogue add-ons. *Open:* adding by QR code (#1041); StageBoard's own list repository does not exist yet.
5. *Partly built:* updates of built-in add-ons from the app's catalogue (#834). *Planned:* the host's regular check of repository sources, the update dialog for them, rollback.
6. *Built (#764):* helper install from StageBoard (§10c). *Open:* offering it right at the "helper missing" message of an add-on, or the steps for platforms that cannot install it (#764).
7. *Planned:* move the built-in add-ons into their own repositories one by one (§14), YouTube first (#771); define the preinstalled set.

**Acceptance:** an add-on that is not built in installs from its repository, works on the devices and keeps working with the internet off; an update shows its new permissions, installs only after confirming and can be rolled back; an unknown publisher shows the warning and a member who is not admin cannot install; a new band has the preinstalled set without internet.

## 14. The built-in add-ons today

Every built-in add-on is a folder under `addons/` on the contract (migration steps 1-6 of 2026-11-20 are done; the old `event`/`call`/`job`/`helper-run` messages and `importAddons.ts` are deleted):

| Folder | Kind | Needs |
|---|---|---|
| `kemper-profiler`, `nux-mg30`, `boss-rc500`, `cq18t-mixer` | MIDI device | – |
| `soundcraft-ui24r` | network device (WebSocket) | – |
| `osc` | sends OSC (method `send`, device state, panel) | – |
| `youtube-download` | service with UI (song editor) | laptop: `yt-dlp`; Android: the helper app |
| `stem-separation` | job | laptop: Python + Demucs |
| `piper-speech` | job | laptop: Piper |
| `ultimate-guitar-import` | look-up | laptop: Chrome |
| `metadata-lookup` | look-up (MusicBrainz over `http`) | – |
| `mock-mixer`, `mock-lighting` | test add-ons (dev builds) | – |

Next: each moves into its own repository (§13f step 7). The helpers for Android of speech, stems and UG are open (feasible, not built - a tablet host says so, #769).

## 15. Writing an add-on

The smallest useful add-on is a manifest and a work script that answers one method. `addons/metadata-lookup/` is a complete real example (one permission, two methods); `addons/osc/` shows device state and a panel; `addons/youtube-download/` a UI slot, a job and a helper.

`manifest.json`:

```json
{
  "id": "hello-tempo",
  "name": "Hello Tempo",
  "version": "0.1.0",
  "apiVersion": 1,
  "protocol": 3,
  "runtime": "device",
  "capabilities": [],
  "permissions": [],
  "workFile": "work.js",
  "contributes": {
    "methods": {
      "msPerBeat": {
        "in": { "type": "object", "required": ["bpm"], "properties": { "bpm": { "type": "number", "minimum": 20, "maximum": 400 } } },
        "out": { "type": "object" },
        "timeoutMs": 1000
      }
    }
  }
}
```

`work.js` (a classic script, no imports; it talks only through messages):

```js
self.onmessage = function (e) {
  var m = e.data
  if (m.type === 'init') return // settings and language arrive here
  if (m.kind !== 'request') return
  if (m.method === 'msPerBeat') {
    self.postMessage({ kind: 'response', id: m.id, ok: true, body: { ms: 60000 / m.body.bpm } })
  } else {
    self.postMessage({ kind: 'response', id: m.id, ok: false, error: { code: 'hello.unknown-method', message: 'Unknown method ' + m.method } })
  }
}
```

To reach the world it sends a capability request and waits for the response with the same `id` (see `request()` in `addons/metadata-lookup/work.js`). To release it: a GitHub repository, a release tagged `v0.1.0` whose assets are `stageboard-addon.json` (the manifest plus `files` with SHA-256 and size of each file) and the files themselves (§13b). A template repository is *planned* (#772).

## 16. Open questions

- **Rate limit** for a view script's method calls (§6b).
- **Content-Security-Policy** for the app's page, to turn the Worker guard into a wall (§6b); `--allow-net` for Node.
- **`http` performed by StageBoard** has no streaming and an 8 MB cap; large files go through a helper. Revisit if an add-on needs more.
- **Preinstalled set** of StageBoard's own add-ons (§13a).
- **Solo without a host:** keeping repository add-ons on the device itself (§13d).
