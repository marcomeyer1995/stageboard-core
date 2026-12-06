# 38 – Test concept for all platforms

As of 2026-12-05. How StageBoard is tested on every platform it runs on: what runs by itself on every pull request, what runs on the test machines on the Proxmox (dev VM and test VMs), and what only a real device can show. docs/37 is one concrete test plan (the baseline); this document is the frame such plans fit into.

## 1. Three levels

| Level | Where | When | Who |
|---|---|---|---|
| **A – CI** | GitHub Actions (`ci.yml`, `desktop.yml`, `ios-sim.yml`) | every pull request (`build-test` is required for `main`); `desktop.yml` when `packages/desktop` changes; `ios-sim.yml` by hand | automatic |
| **B – Test machines** | the dev VM (Android emulators, Linux desktop) and test VMs on the Proxmox (Windows 11, macOS) | before merging a change that touches a platform; the whole matrix before a release | Claude, by script |
| **C – Real devices** | Marco's tablets and phone over USB/adb, the laptop host, the band room | what only hardware shows (§4); short acceptance by Marco | Claude runs, Marco accepts |

Rule: a change is checked on the lowest level that can show its fault. Level B replaces level C where it can (sizes, install, update, start, sync), so the real devices are free for what needs them.

## 2. Platform matrix

| Platform | A – CI | B – Test machines | C – Real devices |
|---|---|---|---|
| **Web app (browser)** | lint, unit tests (vitest), build | `tools/phone-check` (headless Chrome at phone sizes), `tools/stage-map-harness` | Chrome on the laptop |
| **Android app** | build; Java unit tests (`ci.yml`, #1066) | emulators on the dev VM (§3.1): phone, small phone, tablet - install, update, start, layout per size, pairing with a test host | Fire, Redmi tablet, Xiaomi phone (`tools/device`, `tools/test-runner`, `tools/host-test`, `tools/night-test`, `tools/measure`) |
| **Android as host** | host tests (vitest) | emulator as host for a short run | Fire / Redmi as host (`tools/host-test`) |
| **Linux desktop app** | `desktop.yml`: build, AppImage, smoke test (bundled app shown, own host pairs, quit) | the dev VM (xvfb) | the laptop |
| **Windows desktop app** | `desktop.yml`: build, NSIS installer, smoke test on `windows-latest` | Windows 11 VM (§3.2): install from the host's `/app/desktop`, first start, update from the host, autostart, host role, firewall, German Windows | – |
| **macOS desktop app** | – (no Mac build yet) | macOS VM (§3.3): Mac build once it exists, first start, Gatekeeper | – |
| **iPad / iPhone (Safari)** | `ios-sim.yml`: Mobile Safari on iOS Simulators (GitHub macOS runners) | Playwright WebKit (`~/ios-webkit`); later the iOS Simulator in the macOS VM | – |
| **Host (`node-host`, `sync-host`)** | unit tests | test host on its own port and state (docs/37 §0), `tools/host-test` | the laptop host (production - never test against real band data) |

## 3. The test machines

All on the Proxmox (31 GB RAM). The Home Assistant VM and the dev VM always run; the test VMs start only for a test, one at a time, and are shut down afterwards.

### 3.1 Android emulators (dev VM)

- `emulator` and `system-images;android-35;google_apis;x86_64` in `~/Android/Sdk`; the dev VM has KVM (nested).
- AVDs: `sb-phone` (Pixel 7, 1080×2400), `sb-phone-small` (Pixel 4a), `sb-tablet` (Pixel Tablet, 2560×1600), 2 GB each.
- Start without a window: `emulator -avd sb-phone -no-window -no-audio -gpu swiftshader_indirect -no-snapshot -port 5560`, ready in about 70 s; then `adb -s emulator-5560 install -r <apk>`.
- One emulator at a time: the dev VM's 6 GB are then full. More sizes in one run need more RAM for the dev VM (open).
- What an emulator cannot show: real audio output and its latency, USB audio, MIDI hardware, the Fire's own Android, camera/QR.

### 3.2 Windows 11 VM

- VM 120 `sb-win11-test`: Windows 11 Enterprise evaluation (German), user `stageboard`, OpenSSH with the dev VM's key (`ssh stageboard@<ip>`, PowerShell).
- Snapshot `clean` = fresh Windows without StageBoard. Every test starts from it: `qm rollback 120 clean && qm start 120`.
- A program with a window must start in the logged-on session (scheduled task with `/IT`), not in the ssh session. Screenshots via the Proxmox monitor (`screendump`).
- The evaluation runs 90 days (until early March 2027); then the VM is set up again from the ISO and its answer file, unattended.

### 3.3 macOS VM

- VM 121 `sb-macos-test`: macOS Sequoia 15.8 with OpenCore (private use), 8 GB RAM, started by hand. User `stageboard`, logs on by itself, OpenSSH with the dev VM's key (`ssh stageboard@<ip>`), `sudo` without a password, no sleep, no automatic updates.
- Snapshot `clean` = fresh macOS without StageBoard: `qm rollback 121 clean && qm start 121`; it boots without a key press (OpenCore picker times out after 3 s).
- A program with a window starts in the logged-on session with `open -a <App>` over ssh; screenshots via the Proxmox monitor (`screendump`), clicks via QMP `input-send-event` (absolute coordinates).
- Use: Safari against a test host; the Mac build of the desktop app once it exists (#780); with an Apple ID, Xcode and the iOS Simulator (optional - `ios-sim.yml` already covers Mobile Safari).
- No graphics acceleration: slow UI, fine for function tests, not for timing.

## 4. Only real devices show

- Audio: output latency, the native engine, USB audio interfaces (UMC204HD), Bluetooth, unplugging (docs/28, docs/29, docs/30).
- MIDI and pedals on real ports (the `~/Device Emulators` rigs are the step before).
- Locked screen, battery, Android's power saving per vendor (docs/37, `tools/night-test`).
- Camera and QR scan, real Wi-Fi and the band room network.
- How it feels on stage: sizes, reach, light (docs/15, the stage usability rules).

## 5. When what runs

| Change | Required before merge |
|---|---|
| any | A (CI green) |
| app UI | + B: emulators phone and tablet, `tools/phone-check` |
| Android native | + B: emulator install/update; + C: one real tablet |
| desktop app | + A: `desktop.yml`; + B: Windows VM install and first start |
| host / sync | + B: test host; + C: `tools/host-test` on the tablets |
| audio, MIDI, timing | + C: real devices, measured (`tools/measure`) |
| release | the whole matrix, B and C |

## 6. Open

- Scripts that run the level-B checks end to end with one report (emulator sizes, Windows install/update) instead of single commands.
- Mac build of the desktop app (#780) - then the macOS VM tests it.
- RAM for more than one emulator at a time.
