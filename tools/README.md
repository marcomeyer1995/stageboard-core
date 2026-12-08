# tools - working with the test devices

Scripts for testing StageBoard on real devices and in a browser. Node 22+ (no build step), adb
for the devices, Python with numpy for `measure/`. Nothing here ships with the app.

| Tool | What for |
|---|---|
| [cdp](cdp/README.md) | evaluate, navigate, screenshot - the app on a device or any CDP port |
| [device](device/README.md) | install an APK, set and read the volume, wake, info |
| [night-test](night-test/README.md) | does the app keep playing with the screen locked (#724, #789) |
| [phone-check](phone-check/README.md) | pages at phone size in a headless Chrome |
| [test-runner](test-runner/README.md) | checks on the real devices with a report: GUI (cut-off text, sizes), Solo start point (#819) |
| [host-test](host-test/README.md) | a band on tablets alone: found, list, sync, block, delete against one tablet host (#962) |
| [ios-sim](ios-sim/README.md) | the app in Mobile Safari on iOS Simulators (GitHub macOS runners, free) |
| [stage-map-harness](stage-map-harness/README.md) | the real stage map in a browser, no server |
| [measure](measure/README.md) | click/track offset, crosstalk, silence after unplugging (#742) |
| [audio-capture/capture.mjs](audio-capture/capture.mjs) | what the native output really plays, as a WAV file - levels, pitch of two recordings (no cable, no microphone) |
| [soak/soak.mjs](soak/soak.mjs) | hours of simulated devices writing to one band on a host: memory, answer times, errors (#960) |
| [server/deploy-ref.sh](server/deploy-ref.sh) | run the Host from another ref for a test, and back |

**Devices:** copy `devices.example.json` to `devices.json` (git-ignored) and fill in the serials
and models from `adb devices -l`, a free local port per device and how its volume changes. Names in there
are what the tools take (`Redmi`, `Fire`, ...).

**Ground rules** (they come from real mistakes): never type a PIN or a password by script; never
change system settings; read the volume back right before anything plays (at night 0-1); the
release app is not debuggable - use the dev app (`de.stageboard.app.dev`) for `cdp`.

The methods behind them: docs/09 (debug logger, adb ground truth), docs/10 (CDP network capture,
IndexedDB inspection), docs/19 (debug builds, CDP hooks), docs/30 (native output).
