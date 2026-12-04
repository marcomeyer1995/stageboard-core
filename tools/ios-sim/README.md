# ios-sim - the app in Mobile Safari on iOS Simulators

```
Actions > iOS Simulator > Run workflow        # iPad Pro 11, then iPhone 16, in one job
```

Real Mobile Safari on Apple's iOS Simulator, on GitHub's macOS runners - free for this public
repository, no Mac and no device-cloud subscription needed. The workflow
([ios-sim.yml](../../.github/workflows/ios-sim.yml)) builds the app and the Host, starts a
throwaway Host with an empty data folder per device, trusts its certificate in the simulator, and drives
Safari over Appium (XCUITest) with [ios-sim.mjs](ios-sim.mjs):

open the app → browser features (WebMIDI, Web Audio, Opus, …) → found a band → reload →
take over as master, Play, Stop → every System tab → a song's Timeline, Play → decode an
Ogg Opus test track with Web Audio and an `<audio>` element → uncaught errors and the Safari console.

Every step is recorded as passed or failed with its reason; a failed step does not stop the run.
The table lands in the job summary; screenshots, `report.json`, the Safari console and the Host
and Appium logs are in the job's artifact.

**What it cannot show:** touch gestures, background/locked-screen behaviour, audio latency, the
memory limits of a real device - a simulator runs on the Mac's CPU and audio stack.

On a Mac with Xcode the same script runs locally: `npm i -g appium && appium driver install xcuitest`,
start `appium`, a Host on `https://localhost:4720` with an empty data folder, boot a simulator,
then `UDID=<simulator> node tools/ios-sim/ios-sim.mjs`.
