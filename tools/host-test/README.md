# host-test - a band on tablets alone (#962)

```
NODE_TLS_REJECT_UNAUTHORIZED=0 node tools/host-test/no-laptop.mjs --host https://<tablet>:8443
```

Plays a phone against **one tablet as the only host**: founds a band, lists, renames, reads and rotates the code, syncs
a song through the host's database with real PouchDB, joins as a member and as an admin (first PIN, a second device, a
wrong PIN, the recovery digits of the band code), checks, sets and resets PINs, removes a member (its login stops at once),
founds a second band (403 without an admin proof, 201 with), blocks a device, deletes a band, checks it is never founded
again, and asks for jobs a tablet does not do yet (501 with the missing capability, never 404). PASS/FAIL per check, exit 1
on any FAIL. The PINs are made up per run for the band it founds - never a real band's.

**The same suite runs against a laptop host** (#964): `--host https://<laptop>:<port>`. Where a laptop differs on purpose
it checks the laptop's answer instead - it relays every stream, founds a band it is invited to, and asks no admin proof of
the machine it runs on (so the 403 for a second band is only checked from another machine). Result 2026-12-01: laptop test
host 60/60, Fire as the only host 66/66.

It leaves the bands it founded on the host - run it on a test host. For a host that starts with **no band** use the isolated
test app, which has its own storage next to the dev app:

```
cd packages/stage-pwa/android && ./gradlew assembleDebug -PstageboardVersionCode=<n above the installed one> -PstageboardAppIdSuffix=.dev.test
adb -s <serial> install -r app/build/outputs/apk/debug/app-debug.apk       # package de.stageboard.app.dev.test
STAGEBOARD_DEV_APP=de.stageboard.app.dev.test node tools/cdp/cdp.mjs eval <Device> "localStorage.setItem('stageboard-android-host','on'); location.reload()"
```

(The app's join screen also has "This device as a host" for a person without CDP.) Audio, clock sync and a real second
phone stay "needs device verification".


## failover.mjs - primary and backup tablet, no laptop

```
NODE_TLS_REJECT_UNAUTHORIZED=0 node tools/host-test/failover.mjs --primary Fire --backup Phone
```

Both run the isolated test app, whose data it **clears** (on a Xiaomi, where `pm clear` is refused, it wipes the app's
files as the app). The primary stops, the backup takes over, a member and an admin join through the backup (the admin
chooses the first PIN there), the primary comes back and the band is handed back - then the primary must take the login
and know the PIN the backup handed out (#958). Result 2026-12-01 Fire + Xiaomi phone: ALL PASS, takeover after 5.3 s,
handback after 37 s.

## rehearsal.mjs - a rehearsal with a tablet as the only host

```
SB_DEVICES=<devices.json with USB serials> NODE_TLS_REJECT_UNAUTHORIZED=0 node tools/host-test/rehearsal.mjs setup --host Fire --member Phone --out <dir>
```

Clears the isolated test app on both devices, switches the host on on the host tablet, founds a band there (the laptop plays
the admin's phone over HTTP and never types a PIN), joins the member device with the band code and seeds both apps; the
band goes to `<dir>/band.json`. The host tablet then asks its founder for a name and a PIN (a made-up one for this test
band). Use USB serials: a run that switches the host tablet's WiFi off would take CDP over wireless adb with it. Result of the
first dry run (2026-12-01): docs/25 §6j.

## session.mjs - one band's whole life against one host, measured

```
NODE_TLS_REJECT_UNAUTHORIZED=0 node tools/host-test/session.mjs --host https://<host>:<port> --label laptop --json out.json
```

The same script for a laptop host and a tablet host, so the two can be compared (#964, 2026-11-21): three clients with real PouchDBs (two tablets, a laptop
browser) found a band, write 200 songs and 8 setlists, sync live (how long a change takes to arrive, p50/p95), edit one song at once (a conflict, nothing
lost), move a 3 MB track up and down, use add-ons the way the app installs them (a `plugins:` document), push show state to a listener, and delete the band.
PASS/FAIL/SKIP per check, every timing printed. It never types a PIN. For a **laptop** host to run the band's jobs and add-ons the band must be the one it
serves, which needs an admin PIN a script never types: found the band with `--found-only creds.json`, restart the host with
`STAGEBOARD_WORKSPACE=<band id>`, then run with `--band <id> --creds creds.json`. A tablet host needs none of that. One laptop plays all three clients, so
their CPU is the laptop's - the numbers compare the **hosts**, not the clients.

## screen-off.mjs - does a tablet host keep serving with the screen off?

```
STAGEBOARD_DEV_APP=de.stageboard.app.dev.test node tools/host-test/screen-off.mjs <Device> [seconds=480] [https://<tablet>:8443]
```

Puts a 1 s timer on the page's main thread and one in a Worker, switches the screen off with the power key, waits, wakes it and reports the ticks, the
longest gap and - with the host address - whether `/time` (the native server) and `/workspaces` (the page's host code) kept answering. Exit 0 = the page kept
running. Result on the Redmi (WebView 157): it does not - docs/25, "A tablet host serves the band only while its page is visible".

## monitor-mix.mjs - "Mein Monitor-Mix" end to end, with the emulated desk

```
NODE_TLS_REJECT_UNAUTHORIZED=0 node tools/host-test/session.mjs --host https://127.0.0.1:8446 --found-only creds.json   # note the band id
# restart the test host with that band active (STAGEBOARD_WORKSPACE=<band>, or its state file naming it)
node tools/phone-check/phone-check.mjs start
NODE_TLS_REJECT_UNAUTHORIZED=0 node tools/host-test/monitor-mix.mjs --host https://127.0.0.1:8446 --band <band> --creds creds.json
```

The whole way of a desk's state (architecture review point 2, docs/32 §4b): the CQ-18T emulator (`packages/node-host/src/testTools/cq18tDesk.py`,
needs ~/Device Emulators) plugged into the laptop host, the CQ-18T add-on, a stage map that routes the desk's Aux 2 through an in-ear sender and
beltpack to the founder, and the app in a headless Chrome. Checks: the host fetches all 129 levels and mutes when the desk appears; the widget shows
the inputs of my mix by their sources' names and the desk's own levels; faders are >= 48 px to touch; a fader moved on the desk moves the widget's;
a fader moved in the widget sets the desk and reaches the band. Writes into the band - a test host only. First run 2026-12-01: ALL PASS (12).
