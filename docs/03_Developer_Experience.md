# Developer Experience (DX) & AI integration

The project is complex (hardware, plugins, timecode) and is built with AI agents (such as Claude Code), so the architecture has to be built for testability, strict typing and observability from the start.

## 0. Node.js version: via nvm, pinned in `.nvmrc`

Node is managed with [nvm](https://github.com/nvm-sh/nvm) (installed under `~/.nvm`), not through the system `apt` package - Ubuntu's own repository only offers a frozen Node 18 that has had no security patches since April 2025. The project's Node version is in `.nvmrc` (currently 24, the current LTS). Run `nvm use` in a new terminal to activate it; `nvm alias default 'lts/*'` is already set, so new shells should start on the right version by themselves.

All core packages run on their current major versions (Vite 8, Vitest 4; since #964 the host needs no web framework) - no artificial downgrades any more.

**Known pitfall:** in some (especially non-interactive) shells the environment variable `npm_config_prefix` is already set (e.g. to `/usr/local`). nvm then refuses to activate the default version when it is sourced and only says so as a warning, not as an error. Fix: `unset npm_config_prefix` **before** sourcing `nvm.sh`, then check with `node --version`.

## 0a. HTTPS for local development (secure context, #34)

`getUserMedia()` (tuner) and `requestMIDIAccess()` (WebMIDI) need a secure context - plain HTTP is not enough, not even over a LAN IP. Offline stage routers cannot renew a Let's Encrypt certificate, so this runs on one self-signed certificate that Vite and the host share:

```
./scripts/generate-dev-certs.sh          # localhost/127.0.0.1 only
LAN_IP=192.168.x.x ./scripts/generate-dev-certs.sh   # + the LAN address for tablets
```

It writes `certs/dev-cert.pem` + `certs/dev-key.pem` (git-ignored, made anew per machine). `vite.config.ts` and `packages/node-host/src/index.ts` read these files themselves and switch to HTTPS as soon as they exist - **graceful fallback**: without generated certificates everything runs over HTTP as before, nothing crashes. The database does not read the certificate: it has no port of its own and is reached only through the host's `/db` (§0b1). The key is readable only by its own user (`chmod 600`) - whoever has it could pose as this host (the native app pins the certificate).

Once HTTPS is on: set `VITE_HOST_URL` in `.env` to `https://` (see `.env.example`), and set `FRONTEND_ORIGIN` when starting `node-host` to the matching HTTPS origin(s) (`FRONTEND_ORIGIN="https://localhost:5173,https://<lan-ip>:5173"`) - otherwise CORS fails, because the default (`http://localhost:5173`) deliberately does not switch along (the CORS test in `index.test.ts` relies on that stable default). `FRONTEND_ORIGIN`/CORS only matters while Vite's own dev server runs (`npm run dev` in `stage-pwa`) - see below.

**One origin instead of three (2026-09-02, at Marco's explicit request):** browsers trust a self-signed certificate per *origin* (scheme + host + port), not per certificate file - although Vite, the backend and the then database (its own port) shared one certificate file, every new tablet still needed up to three separate "Proceed anyway" taps (one per port). `node-host` now serves the database traffic itself under a `/db` prefix (`databaseRoutes.ts`, since #964 answered by the database host in the same process - each device's own Basic-Auth header goes through unchanged, nothing about the actual authorisation changes) and also serves `stage-pwa`'s build output itself (only if `packages/stage-pwa/dist` exists - `npm run dev` with Vite stays usable for everyday development). `VITE_COUCHDB_URL` no longer exists - `workspaceDb.ts` derives the database URL from `VITE_HOST_URL` (`+ /db/<dbname>`).

For the "like a real device" test or a real gig: `npm run build` in `stage-pwa`, then start `node-host` (it reads `packages/stage-pwa/dist` by itself) and point the tablets only at the one host port. Each tablet then needs a single manual "Proceed anyway" tap on its first visit (self-signed, no CA) - after that the browser remembers the exception for everything: app, API and database sync.

**A name instead of an IP, no port (2026-09-02, at Marco's explicit request):** a real domain such as `stage.board` would need a real DNS server and so internet access at the venue - exactly what the "zero-friction stage requirement" (docs/02) rules out (offline stage routers cannot renew a Let's Encrypt certificate anyway). The solution that works on practically every device without any infrastructure is mDNS - the same mechanism AirPlay, Chromecast and network printers use to be found by name, but limited to the `.local` suffix (only that one is resolved by browsers and operating systems by themselves). It does not clash with a normal DNS server in the same network (e.g. a FritzBox) - `.local` is reserved for exactly this (RFC 6762): resolvers treat the suffix as a special case and never ask the regular DNS server for it. The one real risk is Wi-Fi client/AP isolation (common in guest networks and hotels), which blocks multicast traffic between devices - the only help is knowing about it and falling back to the raw IP.

`node-host` answers `.local` queries itself (`index.ts`, the npm package `multicast-dns`) - no `avahi`/`/etc/avahi/hosts` needed. The first attempt through Avahi failed on a documented Avahi bug ([avahi/avahi#40](https://github.com/avahi/avahi/issues/40)): a static `/etc/avahi/hosts` entry reliably clashes there with the machine's own reverse-DNS record for the same address. The responder in `node-host` simply answers the one query that matters ("who is `stageboard.local`") - no probe/announce/conflict resolution as in real mDNS discovery, so not prone to that bug. It starts with the host and builds its UDP socket itself (`createMdnsSocket` in `index.ts`) instead of leaving it to the library: the library's own choice of the sending interface was unreliable on this machine (Docker's virtual network interfaces next to the real one) - queries arrived, but answers never reached a real device in the LAN (found live). Setting `setMulticastInterface(lanIp)` explicitly fixes that; *binding* to `lanIp` instead of the wildcard address, on the other hand, breaks receiving multicast traffic on Linux entirely (also found live) - both look alike but are quite different parts of the socket setup. `LAN_IP` controls both the address answered and this sending interface; no extra system setup needed.

The same responder announces the host for the native app's host list (`_stageboard._tcp`, #351) under its name: `MDNS_INSTANCE` (e.g. "Stageboard Dev01"), else the computer's name. A host enters each band's device list under the same name (#1092).

**Limits of `.local` in the browser (important in practice):** this only works reliably on devices with mDNS support built into the operating system - macOS/iOS (native Bonjour) and Linux with a correctly set-up resolver (`nsswitch.conf`'s `mdns4_minimal`). **Windows and Android do not resolve `.local` names in the browser by default (not even with `ping`)** - confirmed live on a Windows PC (Edge *and* Firefox, and `ping stageboard.local` on the command line) and an Android tablet, after the interface bugs above were fixed. That is a gap in those operating systems' network stacks, not in this host - nothing on the host side helps. For the "a new member joins" path it does not matter: the QR code (`InviteBandView.tsx`, RosterSetupView.tsx's final screen) encodes the raw IP directly, without any name resolution - the reliable path for practically every device. `stageboard.local` stays a convenience for one's own admin devices (Mac/Linux), not the main path for the whole band. The native app pairs by address and certificate fingerprint anyway (§0c).

Two one-time setup steps per machine remain on the host machine (not on the tablets - they only need the one "Proceed anyway" tap as always):

1. **Port 443 instead of 3001** (so the name alone is enough, without `:3001` in the address - browsers try port 443 for `https://` by themselves): ports below 1024 are privileged, a normal `node` process may not bind them. Once per `node` binary (again after every `nvm install` of a new version):
   ```
   sudo setcap 'cap_net_bind_service=+ep' "$(readlink -f "$(which node)")"
   ```
   Then start `node-host` with `PORT=443` and `LAN_IP=<host IP>`, set `VITE_HOST_URL` in `packages/stage-pwa/.env` to `https://stageboard.local` (no port) and rebuild `stage-pwa` - Vite bakes environment variables in at build time, it does not read them at run time. **Which band the host serves** (plugin sync, Discovery Mode's host participant) is chosen at run time: Settings → "Aktive Band (Hardware)" → "Band wechseln…" (wizard: the current admin's PIN, band list, the band code if needed, admin + PIN of the target band; every step can be cancelled). The choice is kept in `active-workspace.json` in the folder `STAGEBOARD_STATE_DIR` (default `packages/node-host/data`, on the productive host `~/stageboard-data`, see §0b) and survives restarts - a restarted host is on the same band at once. `STAGEBOARD_WORKSPACE=<workspace id>` is only the fallback for the very first start without a stored choice (the file wins). Without an active band neither plugin sync nor Discovery Mode's host participant runs: the host starts and looks healthy, but `GET /plugins` stays `[]` and every `/plugins/:name/trigger` call fails with "Unknown plugin" - `GET /host/active-workspace` shows whether a band is active. Found live on 2026-09-10: a restart without a band set ran unnoticed for days until the first plugin trigger failed. The workspace ids are listed under `GET /workspaces`.
2. **SAN in the certificate** - already done: `scripts/generate-dev-certs.sh` adds `stageboard.local` as an extra SAN, so the shared certificate already covers the name without a second certificate tap.

A device that types the bare domain without a scheme (`stageboard.local` instead of `https://stageboard.local`) often gets `http://` guessed by the browser - for that `node-host` also listens on port 80 and redirects straight to `https://` (same host, same `LAN_IP`/port-443 basis, no further setup step).

## 0b. The productive Host (since 2026-09-25)

Since 2026-09-25 StageBoard is **in productive use** with Marco - everything created from now on (songs, setlists, backing tracks, dashboards, ...) must not be lost by any future iteration. That is why the code, data and process of the real Host are kept apart from the development checkout. The Host is its own machine (192.168.178.158); the development checkout lives on the dev VM.

| What | Where | Why |
|---|---|---|
| **Code** | its own git worktree `~/stageboard-deploy` on the Host (detached HEAD on `origin/main`, its own `node_modules`); `certs` in it is a symlink to `~/stageboard-core/certs` | A development checkout may have WIP branches and uncommitted changes without them landing on the Host by accident. |
| **Data** | `~/stageboard-data/` - `audio/` (backing tracks), `active-workspace.json` (active band), `addons/` (the checked files of the repository add-ons); set through `AUDIO_STORAGE_DIR`, `STAGEBOARD_STATE_DIR`, `PLUGIN_BUNDLE_DIR` | The defaults (`./data` in `packages/node-host`) are a git-ignored folder in the repository - a `git clean -fdx`, a new clone or a worktree switch would have deleted the backing tracks. |
| **Songs, setlists, dashboards, logins, ...** | the host's database (built-in host, LevelDB files in `~/stageboard-data/database`, `STAGEBOARD_DB_DIR`) - no CouchDB, no Docker | kept together with the other data |
| **Process** | systemd **user** unit `~/.config/systemd/user/stageboard.service`, `Restart=always`, linger on (`loginctl enable-linger`) | Starts at boot without a login and again after a crash - before, the host ran under a manual `nohup` and did not come back after a reboot. |

The unit (`%h` = home directory):

```ini
[Unit]
Description=StageBoard Host (compiled main build in ~/stageboard-deploy)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=%h/stageboard-deploy/packages/node-host
Environment=PORT=443
Environment=LAN_IP=192.168.178.158
Environment="MDNS_INSTANCE=Stageboard Dev01"
Environment=AUDIO_STORAGE_DIR=%h/stageboard-data/audio
Environment=STAGEBOARD_STATE_DIR=%h/stageboard-data
Environment=PLUGIN_BUNDLE_DIR=%h/stageboard-data/plugins
Environment=YT_DLP_PATH=%h/.local/bin/yt-dlp
ExecStart=%h/.nvm/versions/node/v24.19.0/bin/node dist/index.js
Restart=always
RestartSec=5
TimeoutStopSec=15

[Install]
WantedBy=default.target
```

**A host set up before 2026-11-28 (#964 step 4):** the package is now called `node-host` (before: `core-backend`), the add-ons are under `addons/` in the repository root. In the unit change `WorkingDirectory=` to `packages/node-host` and remove an `EnvironmentFile=…/couchdb.env` line (and the file itself, nobody reads it any more), then `systemctl --user daemon-reload`. **Then delete `packages/core-backend/` in the deploy worktree:** `dist/` is not in git and stays behind on checkout, and a unit that was not changed would otherwise silently restart the old build. `tools/server/deploy-ref.sh` stops when the unit's directory is missing in the checkout.

`YT_DLP_PATH` points to the official standalone release of yt-dlp (for the YouTube extraction, #5; checksum checked against the release's `SHA2-256SUMS`) - no ffmpeg needed, yt-dlp uses the host's Node as its JS runtime. Port 443 without root works because the nvm Node binary has `cap_net_bind_service`. **On a Node update** (a new version in `.nvmrc`) `ExecStart` has to be changed and the capability set on the new binary: `sudo setcap cap_net_bind_service=ep ~/.nvm/versions/node/<version>/bin/node`, then `systemctl --user daemon-reload && systemctl --user restart stageboard`. Logs: `journalctl --user -u stageboard`.

**yt-dlp keeps itself up to date (#988, since 2026-11-28):** the host's yt-dlp helper checks at most once a week (at start when the last check is older, looked at hourly) and at once - at most once an hour - when a download fails the way it does with an outdated yt-dlp (403 on all formats, "Sign in to confirm", nsig). Only the stable channel (`--update-to stable`), never while yt-dlp runs. The previous program stays as `<YT_DLP_PATH>.previous` and is put back when the new one fails the smoke test (`--version`, a search with one hit). State and last check: `~/stageboard-data/yt-dlp-update.json`, in the log as JSON, and in the app under "Testen" at the YouTube add-on. The same on Linux, Windows and Mac; only the standalone binary can update itself (one installed with pip says so).

**Stop/restart:** the host ends itself on SIGTERM (`gracefulShutdown.ts`): open connections are dropped, all `onClose` hooks run (including the UG plugin's Chrome), after 10 s at the latest it is over; in the log `Stop signal received` → `Shut down cleanly`. `TimeoutStopSec=15` is only the safety net. Until #335 Puppeteer caught SIGTERM without ending the process - every restart hung for 90 s until the SIGKILL.

**MIDI without a desktop login:** the user must be in the group `audio` (`sudo usermod -aG audio marco-linux`, then reboot). Otherwise `/dev/snd/seq` is only reachable through the logind ACL of the *active desktop session* - but the unit starts through linger before the login. Until 2026-09-28 that threw the whole host into a restart loop until somebody logged in at the desktop (#336). Since then the host also starts without MIDI (log `Native MIDI unavailable`), but the host's own MIDI ports are missing until access is there (log `Native MIDI available again`).

**Redeploy after merging a PR** - from the dev VM over ssh (`ssh marco-linux@192.168.178.158`), in `~/stageboard-deploy` on the Host:
1. `git fetch -q origin main && git checkout -q --detach origin/main`
2. `npm ci`, then `npm run build -w shared-types -w sync-host -w node-host -w stage-pwa`.
3. Frontend-only changes need no restart - the host (`nodeHost.ts`) serves `packages/stage-pwa/dist` and reads the file list again as soon as a file is missing (new asset names of a new build). Check: the hash from `curl -sk https://stageboard.local/ | grep -o 'assets/index-[a-zA-Z0-9_-]*\.js'` must match the new build.
4. Backend changes: `systemctl --user restart stageboard`. Then check `GET /host/active-workspace` (must not be `null`, see above).
5. When `stage-pwa` changed: `./scripts/build-android-app.sh` (also rebuilds the web build of step 2 and puts the signed APK into `~/stageboard-data/app`, see §0c) - the installed apps then offer the update.
   Then the desktop app (#780), **on the dev VM**, not on the Host: the Windows installer needs Wine, which only the dev VM has. Check out the commit the Host now runs and run `WINEDEBUG=-all ./scripts/build-desktop-app.sh marco-linux@192.168.178.158:stageboard-data/app/desktop`. It builds the app as version `1.<commit count>.0` and copies the Linux AppImage, the Windows installer and the update feeds over ssh into the Host's `~/stageboard-data/app/desktop` (packages first, feeds last, old versions removed) - desktop apps paired with this host update from `/app/desktop`. Without a target the script puts them into the local `~/stageboard-data/app/desktop`.

**No second host against the same data.** Two hosts running side by side with different configuration (a different port, a different `FRONTEND_ORIGIN`/CORS origin) were once the real cause of a "host not reachable" bug that looked like an app fault, but was only a CORS origin mismatch between a Vite port started differently (5174 instead of 5173) and the host's default. Since productive use there is more: a dev server pointed at the Host's database writes into the real bands. That is why neither `vite --host` nor `tsx watch` (node-host) run as standing processes (stopped deliberately on 2026-09-16); the dev server setup (Vite config, `scripts/generate-dev-certs.sh`) stays in the repository but is not the standard way to test. Whoever uses it again needs a database of their own first. To try a branch on the Host itself: `tools/server/deploy-ref.sh`.

**Deleting a band on the host (without an app login):** `npm run band:delete -w node-host` lists all bands with their id (the active one marked); `npm run band:delete -w node-host -- <ID> --confirm "<exact name>"` deletes one (database + member accounts, like "Band für alle löschen"). The work is done by the running host itself (`POST /host/admin/run`, only from the host machine and only with the host admin login from the systemd unit, which is never shown); it refuses the active band. Meant for leftovers nobody can log into any more (on 2026-10-05 "devclaim-test-band" and "Testband" were removed this way). Deleted databases stay restorable as described below.

**Deleted bands stay restorable (#362):** the built-in database host destroys a deleted database for good. So every deletion - "Band für alle löschen" as well as `npm run band:delete` - first writes the band ZIP every backup is (#363: data, sealed logins and PINs, audio) to `<STATE_DIR>/deleted-bands/<date>_StageBoard-Backup_<Band>_Host.zip` (readable only by its owner). If the copy cannot be written, nothing is deleted. The reason was a band deleted by mistake on 2026-10-04. Restore: `npm run backup:restore -w node-host -- <zip> <band code>` (the host runs and does the work, §0b2), or in the app on any device (join screen → Backup). `deleted-workspaces.json` is separate: the id stays blocked for *founding anew*, the restored band carries on. Old copies are cleaned up by hand, e.g. `find ~/stageboard-data/deleted-bands -mtime +30 -delete`.

**Who may found a band (#364):** the first band on a fresh host may be founded by any device (setup). Every further one only by an admin of a band on this host (the app sends that login along by itself) - or by a request from the host machine itself (localhost or one of its own addresses, so also the browser on the host laptop with the LAN IP) as an emergency exit. Other devices are told that only a band admin can create bands. Wrong admin logins are locked for a few minutes after 5 attempts. Ids of deleted bands (`deleted-workspaces.json` in `STAGEBOARD_STATE_DIR`) are never created again - a deleted band only comes back through the restore below.

**Backup:** the database, `~/stageboard-data` and `certs/` are on a single disk - the backup to a second medium is set up by an admin under System → Backup (§0b2, #363). One format everywhere (Marco, 2026-12-10): the band ZIP (`sync-host` `band-backup`, #1097/#1126) - the whole band database and all audio, with the band code, logins, PIN verifiers and host roster sealed with the band code. The app's "Download backup", the Host's scheduled backup and the copy of a deleted band are the same file. Any device can also back up by itself (Android app, System → Band → Backup, per device): a folder chosen once (Android keeps the permission), a time and how many stay; every band the device holds is written daily as `<date>_StageBoard-Backup_<Band>_Auto.zip`, only those `_Auto` files are pruned (`lib/autoBackup.ts`, `SaveFilePlugin.java`). It runs when the app is open after that time, never while a song plays; audio the device lacks comes from the active band's host, otherwise it is left out and named.

## 0b1. Database access (since 2026-10-06; the database is the built-in host since #960)

The database runs **inside the host process** (`packages/sync-host`, LevelDB files under `~/stageboard-data/database`) and has no port of its own (since 2026-11-30): the host reaches it directly, the devices sync through the host's `/db`. There is no Docker any more. The host admin login (the host's own, not a device's) is **not in the repository** but in `~/.config/stageboard/database.env` (mode 600, lines `STAGEBOARD_DB_USER=` / `STAGEBOARD_DB_PASSWORD=`, randomly generated). Who reads it: the host service (`EnvironmentFile=`) and the command-line tools (`cli/admin.ts` through `serviceEnv.ts`), which use it to ask the running host to do the work. Without the file the developer login `admin`/`admin` applies - only for one's own machine.

- **A host set up before #960:** in the unit rename the environment (`COUCHDB_USER`/`COUCHDB_PASSWORD` → `STAGEBOARD_DB_USER`/`STAGEBOARD_DB_PASSWORD`, `COUCHDB_URL` goes away) and the file (`couchdb.env` → `database.env`, change `EnvironmentFile=`); the old database container and its volume are no longer needed. The host does not take over the bands in it (there were none in productive use yet): they are founded anew.
- **A fresh host:** nothing to set up - the host creates the database on its first start; it creates bands, logins and rules itself, the first band is founded in the app.
- Changing the password: put the new value into the file, `systemctl --user restart stageboard`. The data stays, the login lives only in the process environment.
- File lost: create a new file with a new password and proceed as for a change.
- The devices' logins and the check values of the admin PINs are documents **in each band database** (`account:…`, `anchor:…`, docs/25 §6h) - no separate account store to back up or reconcile.
- Admin logins at the backend's admin routes count only for **their own band** and are locked for a few minutes per account after 5 failed attempts (admin PINs have only 4 digits).

## 0b2. Backup & restore (#363)

Everything important is on one disk: the database (songs, setlists, dashboards, members, logins), `~/stageboard-data` (backing tracks, active band, plugins, app, **Android signing key** - without it the app can never be updated again) and the TLS certificates (`certs/` - new certificates mean pairing every device again).

- **Backup:** the host writes the backup itself (`backupWriter.ts`), started by the targets in the app (below): a dated generation `stageboard-YYYY-MM-DD_HHMM/` with one band ZIP per band (`<date>_StageBoard-Backup_<Band>_Host.zip`, the file the app's "Download backup" writes - restorable in the app on any device), `host.tar.gz` (what is no band's: TLS certificates, the Android signing key, `host-code.txt`, `active-workspace.json`, `deleted-workspaces.json`, the backup targets and their SSH key) and `manifest.json`; the newest `keep` stay. An audio file a band names that is not on the host is left out and named in the status ("Without n audio file(s)"). The target must not be inside the data folder and not on the same disk as the data. If the target is missing or something fails, the reason is in the app's status (Geräte → Host) and in the journal.
- **Confidential:** `host.tar.gz` contains the Android signing key and the private TLS key - whoever has it can sign app updates and pose as the host. Treat the backup medium like a key ring (not in a shared cloud, not lying around). The bands' logins and PINs are sealed with each band's code.
- **Targets in the app (Marco, 2026-10-08):** under **System → Backup** an admin of the active band adds one or more targets - **folder** (USB stick, second disk, ZFS dataset, a NAS share mounted by the system) or **NAS over the network** (SSH/rsync with the host's own key, `<STATE_DIR>/backup-ssh/`; the public key is shown in the app and goes into `~/.ssh/authorized_keys` on the NAS; the generation is written locally first and then copied with rsync). Per target: daily at a time, on plugging in (when the last backup is older than a day), how many generations stay, "Testen" and "Jetzt sichern". The host runs this itself (`node-host/src/backup.ts`, checks every 30 s, never while a song plays, only one backup at a time) and writes it itself (`backupWriter.ts`). Targets and state are in `<STATE_DIR>/backup-targets.json` / `backup-target-status.json`. No separate systemd timer any more. The host deliberately does not mount SMB shares itself (it would need root) - let the system mount the NAS, or use SSH.
- **Restore:** a band: `npm run backup:restore -w node-host -- <band ZIP> <band code> [--force]` (the host must run; it does the work itself) - like "Repair" in the app (#1126): the band keeps its id and band code, the access rules are written as at a founding, logins and PINs come out of the sealed part, the audio goes into the host's audio folder; devices that still have the band connect as before. Into a band that has documents only with `--force` (the file's state is written over it). Or in the app on any device: join screen → Backup. The host's own files: stop the host, unpack `host.tar.gz` into the data folder (`certs/` to the certificates), start. Tested on 2026-12-10 against a throwaway host: all documents, logins, the PIN and 4 audio files back.

## 0b3. Emergency: no admin can get into the band any more (#70)

When nobody can get into a band as admin any more (all devices signed out, PIN forgotten, no other admin there for "Passwort zurücksetzen"): **on the host itself** (shell/SSH) in the repository folder

```bash
cd ~/stageboard-deploy
npm run admin:reset -w node-host                              # list the bands
npm run admin:reset -w node-host -- "<band>"                  # members (admins marked)
npm run admin:reset -w node-host -- "<band>" "<name>"         # a new 4-digit PIN for an admin
npm run admin:reset -w node-host -- "<band>" "<name>" --make-admin   # no admin left: the member becomes admin
```

The band by id or exact name, the member by id or name (case does not matter). The PIN is shown once; then join the band in the app, choose the name, enter the PIN and set an own PIN under Settings. After 5 failed attempts an account is locked for a few minutes (wait, or `systemctl --user restart stageboard`). The work is done by the running host (`POST /host/admin/run`, only from the host machine itself and only with the host admin login from §0b1); the command needs no network and opens no access through the app.

## 0b4. Stem separation on the host (plugin "Spuren trennen", #9)

Optional (Marco 2026-10-15: heavy, not every band needs it) - only with the plugin `stem-separation` installed does the host accept separation jobs and the song editor offer "Spuren trennen". The work is done by a Python script (`packages/node-host/scripts/stem_separate.py`, Demucs) in its own virtual environment, ~1.1 GB plus models:

```
python3 -m venv ~/stageboard-data/stems/venv
~/stageboard-data/stems/venv/bin/pip install torch torchaudio --index-url https://download.pytorch.org/whl/cpu
~/stageboard-data/stems/venv/bin/pip install demucs numpy av
```

- Path: `$STAGEBOARD_STATE_DIR/stems/venv/bin/python`, another one through `STEMS_PYTHON`. If it is missing, the plugin installs anyway; "Testen" and every job say so.
- **No `ffmpeg` needed:** the laptop has no `ffmpeg` program (only GStreamer's libraries); PyAV (`av`) brings its own decoder and reads WebM/Opus, MP3, M4A, WAV.
- Demucs downloads the models (`htdemucs` 4 tracks, `htdemucs_6s` 6 tracks) from Hugging Face on the first run (`~/.cache/huggingface`).
- Time on the Ryzen 7 8845HS: a 2:50 song ~45 s (4 tracks) / ~50 s (6), 7 cores, ~2 GB RAM. One job after the other (job queue `asyncJobWatcher.ts`).
- Result: one WebM/Opus file per track (256 kbit/s, 48 kHz, levels as in the mix - clipped, not scaled; MP3 lost the highs of the sum and ran 25 ms late, 2026-10-15) in the audio store, as a track `kind: 'stem'` with `parentTrackId`; not loaded onto every device and never chosen as a backing track. Separating again replaces the tracks of the same track.

## 0c. Native Android app (Capacitor, #348)

The browser PWA cannot be installed on phones (Chrome installs only from origins with a *trusted* certificate, the host's is self-signed). The app is the same React build in a Capacitor shell (`packages/stage-pwa/android`, `capacitor.config.ts`), the UI is inside the APK.

* **Pairing instead of origin:** the app's origin is `https://localhost`, the host address comes from the invitation QR code (`?ws=&code=&fp=`), the host list on the network or a typed address (`lib/native.ts`, `JoinBandView`).
* **Certificate by fingerprint:** `HostTrustPlugin.java` remembers the SHA-256 fingerprint per host (from the QR code or after confirmation), `PinnedWebViewClient.java` accepts exactly that certificate only - for all requests (API, database sync, SSE, audio; checked on the Samsung phone). The host reports its fingerprint in `GET /server-info` (`certFingerprint`) and allows `https://localhost` through CORS.
* **Toolchain (home directory only, no sudo):** JDK 21 under `~/.local/share/jdk/current`, Android SDK under `~/Android/Sdk` (platform 36, build tools).
* **Release build:** `./scripts/build-android-app.sh` - version number = number of commits (`git rev-list --count HEAD`, always rises on `main`), builds web + APK, signs it and puts `stageboard.apk` + `version.json` into `~/stageboard-data/app` (`STAGEBOARD_APP_DIR`). The host serves that under `/app` (download page), `/app/stageboard.apk`, `/app/version.json` (`appDownload.ts`).
* **Signing key:** `~/stageboard-data/android/release.jks` + `keystore.properties` (password, readable only by the user, never in the repository). **Every update must be signed with exactly this key** - if it is lost, the installed apps cannot be updated any more (only uninstalled and set up anew). That is why both files are backed up to a second medium as well (§0b2).
* **Updates in the app:** at start the app asks `/app/version.json`; if the host's is newer, a bar "Neue App-Version …" appears at the bottom (`AppUpdateBanner`), also System → Einstellungen → App → "Nach Update suchen". The app downloads the APK itself over the pinned certificate (`HostTrustPlugin.downloadAndInstall`) and opens the Android installer; the first time, Android asks once whether StageBoard may install apps.
* **First install:** scanning the invitation QR with the normal camera opens the join page in the browser; on Android it shows "StageBoard-App für Android installieren" (`/app`) - one "Proceed anyway" for the download. Then scan the same QR code in the app.
* **Debug builds** (`./gradlew assembleDebug` in `android/`, onto the device: `adb install -r <apk>`) are a **second app** beside the real one since 2026-10-15: `de.stageboard.app.dev`, "StageBoard Dev", its own icon, its own storage and its own pairing with the host. So they no longer block the real app's updates (before: the same app id, another signature and a higher version number - "package appears to be invalid"). Built without `VITE_APP_VERSION_CODE` it shows "Entwicklungs-Build" and offers no host update. Have only one of the two apps open while playing, otherwise click and announcements come twice. Build the web UI for the dev app with `VITE_DEV_APP=1 npm run build -w stage-pwa`.

## 1. Logging and debug strategy (Home Assistant style)

With many plugins in parallel a plain `console.log` is not enough. The backend uses structured logging.

* **JSON format & metadata:** every log entry is JSON and carries metadata: timestamp, level (DEBUG, INFO, WARN, ERROR), `source` (core or the plugin's name) and a `correlation_id` (to follow events across several stations).
* **The live debug console (planned):** the frontend gets - behind a developer menu - a live console (as in Home Assistant) where the logs of all connected devices and plugins arrive in real time.
* **Plugin sandboxing:** a badly written community plugin that crashes must not take the core (host) down with it. Plugins run isolated; the core catches the crash, switches the plugin off, writes a FATAL log and keeps the rest of the show running (docs/32).

### 1a. Live tablet debugging (until the live debug console exists)

Some bugs only show on the tablet - touch-drag timing, geometry at real screen sizes, things that cannot be reproduced on the laptop. Until the live debug console sketched above exists, this method has proven itself and should be reused for new tablet-only bugs:

1. **A switchable debug logger per feature**, not a permanently active `console.log`. Pattern: `packages/stage-pwa/src/lib/gridDebug.ts`: a `localStorage` flag (`sb:debug:<feature>`), off in normal use, and a `gridLog(...)` wrapper with a fixed `[grid]` tag prefix, placed at the relevant spots (state transitions, the interesting intermediate values of a running calculation). For a new feature copy and adapt that file instead of building a shared abstraction - the tag prefix is what allows filtering later.
2. **Connect the tablet with adb:** enable USB debugging in Android's developer options, plug in the cable, confirm the "Allow USB debugging?" dialog on the tablet. If `adb devices` shows the device as `no permissions (missing udev rules?)` instead of `device`, a udev rule for the vendor id is missing (find it with `lsusb`): a line like `SUBSYSTEM=="usb", ATTR{idVendor}=="<vendor-id>", MODE="0666", GROUP="plugdev"` into `/etc/udev/rules.d/51-android.rules`, then `sudo udevadm control --reload-rules && sudo udevadm trigger` and plug in again. (`sudo` needs a real terminal - the `!` prefix in Claude Code does not give one, so use a terminal window of its own.)
3. **Forward the CDP port:** `adb forward tcp:9222 localabstract:chrome_devtools_remote` - the Chrome DevTools Protocol of the tablet's Chrome is then reachable at `localhost:9222`, without the `chrome://inspect` GUI. For the app's WebView use `tools/cdp` (§1b).
4. **`scripts/tablet-debug.mjs`** drives it from there:
   * `node scripts/tablet-debug.mjs list` - list the open tabs on the tablet.
   * `node scripts/tablet-debug.mjs eval "5173" "localStorage.setItem('sb:debug:grid','1'); location.reload()"` - set the debug flag and reload without touching the tablet.
   * `node scripts/tablet-debug.mjs watch "5173" out.txt grid` - record the tablet's live log stream (filtered on the tag) while the bug is reproduced on the device.
5. **Let it be reproduced, read the log.** The person at the tablet triggers the problem; the recorded log shows the exact state frame by frame - often more telling than a description of the screen, especially for timing and ordering bugs.

That way, for example, a widget resize flicker during drag and drop (compaction solved anew on every drag frame without memory of the last frame, plus a `compactType` detail of react-grid-layout that moved the active widget itself) could be followed on the device instead of guessed.

### 1b. Device tools (`tools/`, #793)

Scripts for the test devices live in [`tools/`](../tools/README.md): `cdp` (evaluate, navigate, screenshot in the app's WebView over adb or any CDP port), `device` (install an APK, volume per device, wake, info), `night-test` (locked screen, #724/#789), `phone-check` (headless Chrome at phone size), `test-runner` (GUI checks on the real devices with a report), `host-test` (a band on tablets alone), `stage-map-harness` (the stage map in a browser without a host), `measure` (click/track offset, crosstalk, silence after unplugging), `audio-capture` (what the native output really plays, as a WAV file), `soak` (hours of simulated devices against a host's database) and `server/deploy-ref.sh` (run the Host from another ref for a test). Device serials go into the git-ignored `tools/devices.json`.

## 2. Testing strategy (hardware abstraction)

AI development works best test-driven. The challenge: the AI (and CI) has no Kemper amp and no mixing desk attached.

* **Interface first (ports & adapters):** the core never talks to a USB port directly, only through an interface (e.g. `IMidiSender`).
* **Hardware mocks:** every device plugin gets a mock first - e.g. a desk plugin gets a simulated endpoint that answers `{ status: "ok", volume: 5 }`. That way the automatic tests can check in-ear routing without a real desk in the room. For MIDI devices there are virtual-MIDI test rigs of the real devices (Kemper, RC-500, MG-30, CQ-18T) on the dev VM.
* **Which test runs where** (CI, test machines, real devices): docs/38.

## 3. AI development: the MCP server (Model Context Protocol, planned)

To use Claude Code as a co-developer effectively, an internal MCP server (development only) is planned that gives Claude context-aware "eyes and hands" in the project. Possible tools:

1. `read_plugin_schema()`: read the standardised schema for new plugins, to know how to build one.
2. `fetch_latest_logs(level="ERROR")`: when told "the MIDI plugin crashes", fetch the latest error logs from the backend and analyse the stack trace.
3. `simulate_trigger(event="midi_pedal_press", payload=...)`: inject a virtual foot press to test whether the timecode reacts correctly.
4. `run_test_suite(target="core/timecode")`: run the tests after writing code, to check nothing broke.

## 4. Guard rails for AI-generated code

So that the AI does not hallucinate or get lost in spaghetti code, it needs strict guard rails:

* **Strict typing (TypeScript & Zod):** every message between core and plugins goes through validated Zod schemas. A plugin that sends a wrong data format fails at once with an error that can be read and corrected.
* **Modular structure (small files):** an add-on must not be a 3000-line file. Logic (what happens?), state (how is it stored?) and I/O (how is it sent to the hardware?) are split into small files that can be tested separately.

**The prompt workflow:**
1. "Write an add-on for the Behringer X32."
2. Claude reads the add-on interface (docs/32) and the mocks for audio routers.
3. Claude writes the tests first (`x32_plugin.test.ts`).
4. Claude implements the logic.
5. Claude runs the tests, sees a failure, corrects it and presents the finished add-on.

## 5. GitHub as the centre & Claude Code integration

Project management, versioning and add-on management happen on GitHub. That matters for contributors and is the main lever for developing with AI:

* **Direct repository access:** Claude (e.g. the `claude-code` CLI) runs in the development environment with read and write access to the cloned repository.
* **Issue-driven development:** requirements are GitHub issues. "Implement issue #42": Claude analyses the issue, finds the relevant files, writes the code, runs the local tests and commits.
* **CI:** GitHub Actions (`.github/workflows/`) run lint, type checks and tests on every push; `main` only takes a squash merge once the `build-test` check is green.

## 6. Language (decided 2026-11-10, #785)

Everything in the repository and the issue tracker is written in **English**: code, comments, commit messages, PR titles and bodies, issues, docs, README. The reason: the add-on model (docs/32) invites contributors from outside, and a mixed tracker (older issues English, newer German) is the first thing they see. Conversations with the maintainer may be in German; what lands in the repo is English.

- UI strings stay in the i18n files, `de` and `en` both maintained.
- Existing German docs (docs/01–docs/31) are translated **when they are next touched**, one PR per doc, docs/32 first; new docs are written in English. The index in CLAUDE.md gives every doc an English summary already.
- Commit messages: `<area>: <what changed>`, English, with the issue number.
- Quoted decisions keep their original German wording only where the exact words matter.

## 7. Release checklist (#792)

What runs before a change reaches the band. "Release" here is every merge to `main` that is then deployed to the Host (§0b) and built into an APK - there is no separate release branch. Find the change's classes below (a change can be in several) and run every row of each; the PR says which ones ran (the template's "Checklist run" field).

### 7a. Always

- What CI runs, at the repository root: `npm run lint --workspaces --if-present` (the test files included), `npm run build --workspaces --if-present` (for `stage-pwa` that is `tsc -b` - `tsc -p … --noEmit` there silently checks nothing) and `npm test --workspaces --if-present`. CI (`build-test`) green before the merge.
- In the PR: what was checked by hand and on which device, and what was not.
- Stored data renamed or re-versioned (a localStorage key, a document shape): the PR says what older devices lose - e.g. "devices pair again" or "the text size is reset once". A setting must survive every ordinary update.

### 7b. Per change class

| Change | Run in addition |
|---|---|
| **UI only** | The page at phone and tablet size (`tools/phone-check`, the emulators of docs/38 §3.1); on the real devices with `tools/test-runner` when layout or sizes changed. Stage sizes: touch ≥ 48 px, text ≥ 16 px. |
| **Audio or timing** (click, track, stems, announcements, MIDI clock and cues, clock sync, native output) | On the real devices - Fire, Redmi and the phone - by ear and measured: `tools/measure` for offsets, `tools/audio-capture` for what the native output plays (levels, pitch, 100/75/50 %). A Rig-Check short run (docs/24, ~30 s) with all devices following. At night: device volume ≤ 5 %. |
| **Audio engine** (C++ engine, native output, USB driver) | All of the above, plus the timestamp capture (docs/30 §8e) and a soak run of ≥ 24 h on one device (docs/30 §8h) before the engine is on by default. |
| **Native app** (Android plugins, Capacitor, Gradle) | A dev build installed over the previous one on a real tablet (update path) and once fresh on an emulator; the release APK is built by the redeploy (§0b step 5). |
| **Host or sync** (`node-host`, `sync-host`, database, pairing) | A throwaway host first (`tools/server/deploy-ref.sh`, or a test machine of docs/38); `tools/host-test` on the tablets; `tools/soak` for a few hours when the database host changed. After the deploy: `GET /host/active-workspace` is not `null`. |
| **Desktop app** | The `desktop.yml` workflow; install and first start on the Windows VM (docs/38 §3.2). |

### 7c. After the merge

1. Redeploy to the Host (§0b, steps 1-4); check the frontend hash.
2. When `stage-pwa` changed: build the APK (§0b step 5, version = commit count, nothing to bump by hand) and the desktop app; the installed apps offer the update.
3. Update the devices that are used next and check that they come up on the band (paired, synced, Gig master where it was).
EOF