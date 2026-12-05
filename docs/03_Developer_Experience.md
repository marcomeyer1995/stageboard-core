# Developer Experience (DX) & KI-Integration

Da das Projekt hochkomplex ist (Hardware, Plugins, Timecode) und mithilfe von KI-Agenten (wie Claude Code) entwickelt werden soll, muss die Architektur von Beginn an auf Testbarkeit, strikte Typisierung und Beobachtbarkeit (Observability) ausgelegt sein.

## 0. Node.js-Version: via nvm, gepinnt in `.nvmrc`

Node wird über [nvm](https://github.com/nvm-sh/nvm) verwaltet (installiert unter `~/.nvm`), nicht über das System-`apt`-Paket — Ubuntus eigenes Repo bietet nur ein eingefrorenes Node 18 an, das seit April 2025 keine Sicherheitspatches mehr bekommt. Die Projekt-Node-Version steht in `.nvmrc` (aktuell 24, aktuelle LTS). In einem neuen Terminal `nvm use` ausführen, um sie zu aktivieren; `nvm alias default 'lts/*'` ist bereits gesetzt, neue Shells sollten automatisch auf der richtigen Version starten.

Alle Kern-Pakete laufen auf ihren aktuellen Major-Versionen (Vite 8, Vitest 4; der Host braucht seit #964 kein Web-Framework mehr) — keine künstlichen Downgrades mehr nötig.

**Bekannte Stolperfalle:** In manchen (insbesondere nicht-interaktiven) Shells ist die Umgebungsvariable `npm_config_prefix` bereits gesetzt (z.B. auf `/usr/local`). nvm verweigert dann das automatische Aktivieren der Default-Version beim Sourcen und meldet das nur als Warnung, nicht als Fehler. Fix: `unset npm_config_prefix` **vor** dem Sourcen von `nvm.sh` ausführen, dann `node --version` zur Kontrolle prüfen.

## 0a. HTTPS für lokale Entwicklung (secure context, #34)

`getUserMedia()` (Tuner) und `requestMIDIAccess()` (WebMIDI) verlangen einen Secure Context - reines HTTP reicht nicht, auch nicht über eine LAN-IP. Da Offline-Bühnen-Router kein Let's-Encrypt-Zertifikat erneuern können, läuft das über ein einziges, selbstsigniertes Zertifikat, das sich Vite, Fastify und CouchDB teilen:

```
./scripts/generate-dev-certs.sh          # nur localhost/127.0.0.1
LAN_IP=192.168.x.x ./scripts/generate-dev-certs.sh   # + LAN-Adresse für Tablets
```

Schreibt `certs/dev-cert.pem` + `certs/dev-key.pem` (gitignored, pro Maschine neu erzeugt). `vite.config.ts` und `packages/node-host/src/index.ts` lesen diese Dateien selbst und schalten automatisch auf HTTPS um, sobald sie existieren - **graceful fallback**: ohne generierte Zertifikate läuft alles wie bisher über HTTP, nichts crasht. Die Datenbank liest das Zertifikat nicht: sie ist nur auf dem Rechner selbst erreichbar (HTTP, Port 5984), die Geräte gehen über den `/db`-Proxy des Backends. Der Schlüssel ist deshalb nur für den eigenen Benutzer lesbar (`chmod 600`) - wer ihn hat, könnte sich als dieser Host ausgeben (die native App pinnt das Zertifikat).

Sobald HTTPS aktiv ist: `.env` auf `https://` für `VITE_HOST_URL` umstellen (siehe `.env.example`), und `FRONTEND_ORIGIN` beim Start von `node-host` auf die passende(n) HTTPS-Origin(s) setzen (`FRONTEND_ORIGIN="https://localhost:5173,https://<lan-ip>:5173"`) - sonst schlägt CORS fehl, weil der Default (`http://localhost:5173`) bewusst nicht automatisch mitwechselt (der CORS-Test in `index.test.ts` hängt an diesem stabilen Default). `FRONTEND_ORIGIN`/CORS ist nur relevant, solange Vites eigener Dev-Server läuft (`npm run dev` in `stage-pwa`) - siehe unten.

**Ein Origin statt drei (2026-09-02, vierter Follow-up, auf Marcos ausdrücklichen Wunsch):** Browser vertrauen einem selbstsignierten Zertifikat pro *Origin* (Schema+Host+Port), nicht pro Zertifikatsdatei - obwohl Vite, Fastify und die damalige Datenbank (eigener Port) dieselbe Zertifikatsdatei teilen, brauchte jedes neue Tablet trotzdem bis zu drei separate "Trotzdem fortfahren"-Taps (einen je Port). `node-host` proxied den Datenbank-Traffic jetzt selbst unter einem `/db`-Prefix (`index.ts`, die Route `/db` (`databaseRoutes.ts`, seit #964 vom Datenbank-Host im selben Prozess beantwortet) - reiner Passthrough, das eigene Basic-Auth-Header jedes Geräts geht unverändert an die Datenbank durch, nichts an der eigentlichen Autorisierung ändert sich) und kann zusätzlich `stage-pwa`s Build-Output selbst ausliefern (`@fastify/static`, nur falls `packages/stage-pwa/dist` existiert - `npm run dev` mit Vite bleibt für die alltägliche Entwicklung unverändert nutzbar). `VITE_COUCHDB_URL` gibt es dementsprechend nicht mehr - `workspaceDb.ts` leitet die Datenbank-URL direkt aus `VITE_HOST_URL` ab (`+ /db/<dbname>`).

Für den "wie ein echtes Gerät"-Test bzw. einen echten Gig: `npm run build` in `stage-pwa`, dann `node-host` starten (liest `packages/stage-pwa/dist` automatisch) und Tablets nur noch auf den einen Host-Port zeigen lassen. Jedes Tablet braucht dann nur noch einen einzigen manuellen "Trotzdem fortfahren"-Tap beim ersten Aufruf (selbstsigniert, keine CA) - danach merkt sich der Browser die Ausnahme für alles: App, API und Datenbank-Sync.

**Ein Name statt einer IP, kein Port (2026-09-02, fünfter Follow-up, auf Marcos ausdrücklichen Wunsch):** Eine echte Domain wie `stage.board` würde einen echten DNS-Server und damit Internetzugang am Gig-Ort voraussetzen - genau das, was die "Zero-Friction Stage Requirement" (docs/02) bewusst ausschließt (Offline-Bühnen-Router können ohnehin kein Let's-Encrypt-Zertifikat erneuern). Die Lösung, die ohne jede Infrastruktur auf praktisch jedem Gerät funktioniert, ist mDNS - derselbe Mechanismus, über den AirPlay/Chromecast/Netzwerkdrucker sich per Namen statt IP finden lassen, aber auf den `.local`-Suffix beschränkt (nur den lösen Browser/Betriebssysteme automatisch auf). Kollidiert nicht mit einem normalen DNS-Server im selben Netz (z.B. einer FritzBox) - `.local` ist genau dafür reserviert (RFC 6762): Resolver behandeln die Endung als Sonderfall und fragen dafür nie den regulären DNS-Server. Der einzige reale Risikofaktor ist WLAN-Client-/AP-Isolation (üblich bei Gäste-Netzen/Hotels), die Multicast-Traffic zwischen Geräten blockiert - dagegen hilft nur, es zu wissen und notfalls auf die rohe IP auszuweichen.

`node-host` beantwortet `.local`-Anfragen inzwischen selbst (`index.ts`, das npm-Paket `multicast-dns`) - kein `avahi`/`/etc/avahi/hosts` mehr nötig. Der ursprüngliche Versuch darüber ist an einem dokumentierten Avahi-Bug gescheitert ([avahi/avahi#40](https://github.com/avahi/avahi/issues/40)): ein statischer `/etc/avahi/hosts`-Eintrag kollidiert dort zuverlässig mit dem eigenen Reverse-DNS-Record der Maschine für dieselbe Adresse. Der eigene Responder in `node-host` beantwortet stattdessen einfach direkt die eine Anfrage, die zählt ("wer ist `stageboard.local`") - kein Probe/Announce/Konfliktabgleich wie bei echtem mDNS-Discovery, also auch nicht anfällig für diesen Bug. Startet automatisch mit dem Server und baut sich sein UDP-Socket selbst zusammen (`createMdnsSocket` in `index.ts`), statt es der Bibliothek zu überlassen: deren eigene Auswahl des Sende-Interfaces war auf dieser Maschine (Docker-eigene virtuelle Netzwerk-Interfaces neben dem echten) unzuverlässig - Anfragen kamen zwar an, Antworten haben aber nie ein reales Gerät im LAN erreicht (live gefunden). `setMulticastInterface(lanIp)` fest zu setzen behebt das; auf `lanIp` statt der Wildcard-Adresse zu *binden* dagegen bricht auf Linux das Empfangen von Multicast-Traffic komplett (auch das live gefunden) - beides sieht ähnlich aus, ist aber ein grundverschiedener Teil des Socket-Setups. `LAN_IP` steuert dabei sowohl die zurückgegebene Adresse als auch dieses Sende-Interface; kein zusätzliches System-Setup mehr nötig.

**Grenzen von `.local` im Browser (wichtig für die Praxis):** Verlässlich funktioniert das nur auf Geräten mit eingebauter mDNS-Unterstützung im Betriebssystem selbst - macOS/iOS (natives Bonjour) und Linux mit korrekt eingerichtetem Resolver (wie diese Dev-Maschine, `nsswitch.conf`s `mdns4_minimal`). **Windows und Android lösen `.local`-Namen im Browser (und selbst per `ping`, am Betriebssystem-Resolver vorbei am Browser getestet) standardmäßig nicht auf** - live an einem Windows-PC (Edge *und* Firefox, sowie `ping stageboard.local` direkt in der Kommandozeile) und einem Android-Tablet bestätigt, nachdem die Interface-Bugs oben bereits behoben waren. Das ist keine Einschränkung dieses Servers, sondern eine Lücke in den jeweiligen Betriebssystem-Netzwerkstacks selbst - dagegen hilft server-seitig nichts. Für den eigentlichen "neues Mitglied tritt bei"-Weg zählt das ohnehin nicht: der QR-Code (`InviteBandView.tsx`, RosterSetupView.tsx's Abschlussbildschirm) codiert direkt die rohe IP, ganz ohne Namensauflösung - der zuverlässige Weg für praktisch jedes Gerät, unabhängig von alledem. `stageboard.local` bleibt die Komfortabkürzung für eigene Admin-Geräte (Mac/Linux), nicht der primäre Weg für die ganze Band.

Zwei einmalige, pro Maschine auszuführende Setup-Schritte bleiben auf der Host-Maschine (nicht auf den Tablets - die brauchen wie immer nur den einen "Trotzdem fortfahren"-Tap):

1. **Port 443 statt 3001** (damit der Name allein reicht, ganz ohne `:3001` in der Adresse - Browser probieren bei `https://` ohnehin automatisch Port 443): Ports unter 1024 sind privilegiert, ein normaler `node`-Prozess darf sie ohne Weiteres nicht binden. Einmalig, pro `node`-Binary (bei jedem `nvm install` einer neuen Version erneut nötig):
   ```
   sudo setcap 'cap_net_bind_service=+ep' "$(readlink -f "$(which node)")"
   ```
   Danach `node-host` mit `PORT=443` und `LAN_IP=<Host-IP>` starten - `packages/stage-pwa/.env`s `VITE_HOST_URL` entsprechend auf `https://stageboard.local` (ohne Port) setzen und `stage-pwa` neu bauen, da Vite Umgebungsvariablen zur Build-Zeit fest einbackt, nicht zur Laufzeit liest. **Welche Band der Server bedient** (Plugin-Sync, Discovery Modes Server-Teilnehmer) wird zur Laufzeit gewählt: Einstellungen -> "Aktive Band (Hardware)" -> "Band wechseln…" (Wizard: PIN des aktuellen Admins, Bandliste, ggf. Band-Code, Admin + PIN der Ziel-Band; jeder Schritt abbrechbar). Die Wahl steht in `active-workspace.json` im Ordner `STAGEBOARD_STATE_DIR` (Default `packages/node-host/data`, auf dem produktiven Server `~/stageboard-data`, siehe 0b) und überlebt Neustarts - ein neu gestarteter Server ist sofort wieder auf derselben Band. `STAGEBOARD_WORKSPACE=<Workspace-ID>` ist nur noch der Fallback für den allerersten Start ohne gespeicherte Wahl (die Datei hat Vorrang). Ohne aktive Band läuft weder Plugin-Sync noch Discovery Modes Server-Teilnehmer: der Server startet, sieht gesund aus, aber `GET /plugins` bleibt `[]` und jeder `/plugins/:name/trigger`-Aufruf schlägt mit "Unknown plugin" fehl - `GET /server/active-workspace` zeigt, ob eine Band aktiv ist. Live gefunden, 2026-09-10: ein Neustart ohne gesetzte Band lief tagelang unauffällig, bis der erste Plugin-Trigger fehlschlug. Die Workspace-IDs stehen unter `GET /workspaces`.
2. **SAN im Zertifikat** - bereits erledigt: `scripts/generate-dev-certs.sh` nimmt `stageboard.local` automatisch als zusätzlichen SAN mit auf, das gemeinsame Zertifikat deckt den Namen also schon ab, ohne einen zweiten Zertifikats-Tap zu erzwingen.

Ein Gerät, das die nackte Domain ohne Schema eintippt (`stageboard.local` statt `https://stageboard.local`), bekommt vom Browser oft `http://` geraten - dafür lauscht `node-host` zusätzlich auf Port 80 und leitet direkt auf `https://` um (derselbe Server, dieselbe `LAN_IP`/Port-443-Grundlage, kein weiterer Setup-Schritt).

## 0b. Der produktive Host (seit 2026-09-25)

Seit 2026-09-25 ist StageBoard bei Marco **produktiv im Einsatz** - alles, was ab jetzt angelegt wird (Songs, Setlists, Backing-Tracks, Dashboards, ...), darf durch keine künftige Iteration mehr verloren gehen. Deshalb sind Code, Daten und Prozess des echten Hosts vom Entwicklungs-Checkout getrennt:

| Was | Wo | Warum |
|---|---|---|
| **Code** | eigener Git-Worktree `~/stageboard-deploy` (losgelöster HEAD auf `origin/main`, eigene `node_modules`); `certs` darin ist ein Symlink auf `~/stageboard-core/certs` | Der Entwicklungs-Checkout `~/stageboard-core` darf WIP-Branches und uncommittete Änderungen haben, ohne dass sie versehentlich auf dem Server landen. |
| **Daten** | `~/stageboard-data/` - `audio/` (Backing-Tracks), `active-workspace.json` (aktive Band), `addons/` (die geprüften Dateien der Repository-Add-ons); gesetzt über `AUDIO_STORAGE_DIR`, `STAGEBOARD_STATE_DIR`, `PLUGIN_BUNDLE_DIR` | Die Defaults (`./data` in `packages/node-host`) liegen in einem git-ignorierten Ordner im Repo - ein `git clean -fdx`, ein neuer Clone oder ein Worktree-Wechsel hätte die Backing-Tracks gelöscht. |
| **Songs, Setlists, Dashboards, Logins, ...** | die Datenbank des Hosts (eingebauter Host, LevelDB-Dateien in `~/stageboard-data/database`, `STAGEBOARD_DB_DIR`) - kein CouchDB, kein Docker | liegt mit den übrigen Daten zusammen |
| **Prozess** | systemd-**User**-Unit `~/.config/systemd/user/stageboard.service`, `Restart=always`, Linger aktiv (`loginctl enable-linger`) | Startet beim Booten ohne Login und nach einem Absturz neu - vorher lief der Server per Hand-`nohup` und kam nach einem Reboot nicht zurück. |

Die Unit (`%h` = Home-Verzeichnis):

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

**Server, der vor 2026-11-28 eingerichtet wurde (#964 Schritt 4):** Das Paket heißt jetzt `node-host` (vorher `core-backend`), die Add-ons liegen unter `addons/` im Repo-Root. In der Unit `WorkingDirectory=` auf `packages/node-host` ändern und eine `EnvironmentFile=…/couchdb.env`-Zeile entfernen (die Datei selbst auch, sie liest niemand mehr), dann `systemctl --user daemon-reload`. **Danach `packages/core-backend/` im Deploy-Worktree löschen:** `dist/` ist nicht im Git, bleibt beim Checkout liegen, und eine nicht umgestellte Unit würde sonst still den alten Stand neu starten. `tools/server/deploy-ref.sh` bricht ab, wenn das Verzeichnis der Unit im Checkout fehlt.

`YT_DLP_PATH` zeigt auf das offizielle Standalone-Release von yt-dlp (für die YouTube-Extraktion, #5; Checksumme gegen `SHA2-256SUMS` des Releases geprüft) - kein ffmpeg nötig, als JS-Runtime nutzt yt-dlp das Node des Servers. Aktualisieren: `~/.local/bin/yt-dlp -U`. Port 443 ohne root geht, weil das nvm-Node-Binary `cap_net_bind_service` hat. **Bei einem Node-Update** (neue Version in `.nvmrc`) muss `ExecStart` angepasst und die Capability auf das neue Binary gesetzt werden: `sudo setcap cap_net_bind_service=ep ~/.nvm/versions/node/<version>/bin/node`, dann `systemctl --user daemon-reload && systemctl --user restart stageboard`. Logs: `journalctl --user -u stageboard` (ersetzt das frühere `real-server.log`).

**yt-dlp hält sich selbst aktuell (#988, seit 2026-11-28):** Der yt-dlp-Helfer des Hosts prüft höchstens einmal pro Woche (beim Start, wenn die letzte Prüfung älter ist, und stündlich nachgesehen) und sofort - höchstens einmal pro Stunde -, wenn ein Download so scheitert wie bei einem veralteten yt-dlp (403 auf alle Formate, „Sign in to confirm“, nsig). Nur der stabile Kanal (`--update-to stable`), nie während yt-dlp läuft. Das vorige Programm bleibt als `<YT_DLP_PATH>.previous` liegen und wird zurückgelegt, wenn das neue den Rauchtest (`--version`, eine Suche mit einem Treffer) nicht besteht. Stand und letzte Prüfung: `~/stageboard-data/yt-dlp-update.json`, im Log als JSON, und in der App unter „Testen“ beim YouTube-Add-on. Gilt auf Linux, Windows und Mac gleich; nur das Standalone-Binary kann sich selbst aktualisieren (ein per pip installiertes meldet das).


**Stoppen/Neustart:** Der Server beendet sich auf SIGTERM selbst (`gracefulShutdown.ts`): offene Verbindungen werden getrennt, alle `onClose`-Hooks laufen (inkl. Chrome des UG-Plugins), spätestens nach 10 s ist Schluss; im Log `Stop signal received` → `Shut down cleanly`. `TimeoutStopSec=15` ist nur das Sicherheitsnetz. Bis #335 hat Puppeteer SIGTERM abgefangen, ohne den Prozess zu beenden - jeder Neustart hing 90 s bis zum SIGKILL.

**MIDI ohne Desktop-Login:** Der Benutzer muss in der Gruppe `audio` sein (`sudo usermod -aG audio marco-linux`, danach neu booten). Sonst ist `/dev/snd/seq` nur über die logind-ACL der *aktiven Desktop-Sitzung* erreichbar - die Unit startet per Linger aber schon vor dem Login. Bis 2026-09-28 riss das den ganzen Server in eine Neustart-Schleife, bis jemand sich am Desktop anmeldete (#336). Seitdem startet der Server auch ohne MIDI (Log `Native MIDI unavailable`), die Server-eigenen MIDI-Ports fehlen dann aber, bis der Zugriff da ist (Log `Native MIDI available again`).

**Redeploy nach dem Mergen eines PRs:**
1. `cd ~/stageboard-deploy && git fetch && git checkout --detach origin/main`
2. `npm ci`, falls sich Abhängigkeiten geändert haben; dann `npm run build -w shared-types`, `npm run build -w node-host` (nur falls Backend-Code sich geändert hat) und `npm run build -w stage-pwa`.
3. Reine Frontend-Änderungen brauchen keinen Neustart - der Host (`nodeHost.ts`) liefert `packages/stage-pwa/dist` aus und liest die Dateiliste neu ein, sobald eine Datei fehlt (neue Asset-Namen eines neuen Builds). Prüfen: der Hash aus `curl -sk https://stageboard.local/ | grep -o 'assets/index-[a-zA-Z0-9_-]*\.js'` muss zum neuen Build passen.
4. Backend-Änderungen: `systemctl --user restart stageboard`. Danach `GET /host/active-workspace` prüfen (darf nicht `null` sein, siehe oben).
5. Hat sich `stage-pwa` geändert: `./scripts/build-android-app.sh` (baut auch den Web-Build aus Schritt 2 neu und legt das signierte APK nach `~/stageboard-data/app`, siehe 0c) - danach bieten die installierten Apps das Update an.
   Then the desktop app (#780), **on the dev VM**, not on the host: the Windows installer needs Wine, which only the dev VM has. Check out the commit the host now runs and run `WINEDEBUG=-all ./scripts/build-desktop-app.sh marco-linux@192.168.178.158:stageboard-data/app/desktop`. It builds the app as version `1.<commit count>.0` and copies the Linux AppImage, the Windows installer and the update feeds over ssh into the host's `~/stageboard-data/app/desktop` (packages first, feeds last, old versions removed) - desktop apps paired with this host update from `/app/desktop`. Without a target the script puts them into the local `~/stageboard-data/app/desktop`.

**Kein zweiter Server gegen dieselben Daten.** Zwei parallele, unterschiedlich konfigurierte Server (unterschiedlicher Port, unterschiedliche `FRONTEND_ORIGIN`/CORS-Origin) waren bereits einmal die eigentliche Ursache eines "Host nicht erreichbar"-Bugs, der wie ein App-Fehler aussah, aber nur eine CORS-Origin-Diskrepanz zwischen einem abweichend gestarteten Vite-Port (5174 statt 5173) und dem Server-Default war. Seit dem Produktivbetrieb kommt hinzu: ein `npm run dev` im Entwicklungs-Checkout verbindet sich mit **derselben** Datenbank und schreibt damit in die echten Bands (Audio und aktive Band kämen dagegen aus dem leeren lokalen `./data`). Weder `vite --host` noch `tsx watch` (node-host) laufen deshalb als eigene, dauerhafte Prozesse (bewusst gestoppt am 2026-09-16); die Dev-Server-Infrastruktur (Vite-Config, `scripts/generate-dev-certs.sh`) bleibt im Repo, ist aber nicht der Standard-Testweg. Wer sie wieder nutzt, braucht vorher eine eigene CouchDB-Instanz bzw. eigene Datenbanken.

**Band auf dem Server löschen (ohne App-Login):** `npm run band:delete -w node-host` listet alle Bands mit ID (die aktive markiert); `npm run band:delete -w node-host -- <ID> --confirm "<genauer Name>"` löscht eine (Datenbank + Mitglieder-Konten, wie „Band für alle löschen"). Die Arbeit macht der laufende Host selbst (`POST /host/admin/run`, nur vom Host-Rechner und nur mit dem Host-Admin-Login aus der systemd-Unit, das nie ausgegeben wird); die aktive Band verweigert er. Gedacht für Reste, in die sich niemand mehr einloggen kann (am 2026-10-05 so „devclaim-test-band" und „Testband" entfernt). Gelöschte Datenbanken bleiben wie unten beschrieben wiederherstellbar.

**Gelöschte Bands bleiben wiederherstellbar (#362):** Der eingebaute Datenbank-Host zerstört eine gelöschte Datenbank endgültig (die Wiederherstellungsfunktion der früheren Datenbank gibt es hier nicht). Deshalb schreibt jedes Löschen - „Band für alle löschen" wie `npm run band:delete` - vorher eine Kopie nach `<STAGEBOARD_STATE_DIR>/deleted-bands/stageboard-<id>-<datum>_<zeit>/` (alle aktuellen Dokumente und die Zugriffsregeln, im Format einer Backup-Generation; Datei nur für den Besitzer lesbar, sie enthält Logins und den Band-Code; ohne Revisionsverlauf). Lässt sich die Kopie nicht schreiben, wird **nicht** gelöscht. Anlass war am 2026-10-04 eine versehentlich gelöschte Band. Wiederherstellen: `npm run backup:restore -w node-host -- ~/stageboard-data/deleted-bands/stageboard-<id>-<datum>_<zeit> stageboard-<id>` (der Host läuft und macht die Arbeit, §0b2) - Dokumente, Logins und PINs sind zurück, und die ID ist wieder frei (`deleted-workspaces.json` ist davon unabhängig: die ID bleibt für *neues Gründen* gesperrt, die wiederhergestellte Band läuft weiter). Alte Kopien räumt man von Hand auf, z. B. `find ~/stageboard-data/deleted-bands -maxdepth 1 -mtime +30 -exec rm -r {} +`.

**Wer eine Band gründen darf (#364):** Die erste Band auf einem frischen Host darf jedes Gerät anlegen (Einrichtung). Jede weitere nur ein Admin einer Band auf diesem Server (die App schickt dessen Login automatisch mit) - oder eine Anfrage vom Host-Rechner selbst (localhost oder eine seiner eigenen Adressen, also auch der Browser auf dem Server-Laptop mit der LAN-IP) als Notausgang. Andere Geräte bekommen die Meldung, dass nur ein Band-Admin Bands anlegen kann. Falsche Admin-Logins werden nach 5 Versuchen für einige Minuten gesperrt. IDs gelöschter Bands (`deleted-workspaces.json` in `STAGEBOARD_STATE_DIR`) werden so nie wieder angelegt - eine gelöschte Band kommt nur über die Wiederherstellung unten zurück.

**Backup:** die Datenbank, `~/stageboard-data` und `certs/` liegen auf einer einzigen Platte - die Sicherung auf ein zweites Medium richtet ein Admin unter System → Backup ein (§0b2, #363). Der manuelle Snapshot in der App (System → Backup, `workspaceSnapshot.ts`) enthält weder die Backing-Tracks noch `logical-devices`/`devices`/`device-transport-config`.

## 0b1. Datenbank-Zugang (seit 2026-10-06, Datenbank seit #960 der eingebaute Host)

Die Datenbank läuft **im Host-Prozess** (`packages/sync-host`, LevelDB-Dateien unter `~/stageboard-data/database`) und hat keinen eigenen Port (seit 2026-11-30): der Host greift direkt darauf zu, die Geräte synchronisieren über `/db` des Hosts. Es gibt kein Docker mehr. Das Host-Admin-Login (das des Hosts selbst, nicht das eines Geräts) steht **nicht im Repo**, sondern in `~/.config/stageboard/database.env` (Rechte 600, Zeilen `STAGEBOARD_DB_USER=` / `STAGEBOARD_DB_PASSWORD=`, zufällig erzeugt). Wer es liest: der Host-Dienst (`EnvironmentFile=`) und die Kommandozeilen-Werkzeuge (`cli/admin.ts` über `serviceEnv.ts`), die damit den laufenden Host um die Arbeit bitten. Ohne die Datei gilt das Entwickler-Login `admin`/`admin` - nur für den eigenen Rechner.

- **Server, der vor #960 eingerichtet wurde:** in der Unit die Namen der Umgebung ändern (`COUCHDB_USER`/`COUCHDB_PASSWORD` → `STAGEBOARD_DB_USER`/`STAGEBOARD_DB_PASSWORD`, `COUCHDB_URL` entfällt) und die Datei umbenennen (`couchdb.env` → `database.env`, `EnvironmentFile=` anpassen); der alte Datenbank-Container und sein Volume werden nicht mehr gebraucht. Die Bands darin übernimmt der Host nicht (es gibt noch keine im Produktivbetrieb): sie werden neu gegründet.
- **Frischer Server:** nichts einzurichten - der Host legt die Datenbank beim ersten Start an; Bands, Logins und Regeln legt er selbst an, die erste Band wird in der App gegründet.
- Passwort wechseln: neuen Wert in die Datei, `systemctl --user restart stageboard`. Die Daten bleiben, das Login steht nur in der Prozess-Umgebung.
- Datei verloren: neue Datei mit neuem Passwort anlegen und wie beim Wechsel vorgehen.
- Die Logins der Geräte und die Prüfwerte der Admin-PINs sind Dokumente **in jeder Band-Datenbank** (`account:…`, `anchor:…`, docs/25 §6h) - kein eigener Konten-Bestand, den man sichern oder abgleichen müsste.
- Admin-Logins an den Admin-Routen des Backends gelten nur für **die eigene Band** und werden nach 5 Fehlversuchen pro Konto einige Minuten gesperrt (Admin-PINs haben nur 4 Ziffern).

## 0b2. Backup & Wiederherstellung (#363)

Alles Wichtige liegt auf einer Platte: die Datenbank (Songs, Setlisten, Dashboards, Mitglieder, Logins), `~/stageboard-data` (Backing-Tracks, aktive Band, Plugins, App, **Android-Signierschlüssel** - ohne ihn lässt sich die App nie mehr aktualisieren) und die TLS-Zertifikate (`certs/` - neue Zertifikate heißt: jedes Gerät neu koppeln).

- **Backup:** Der Host schreibt die Sicherung selbst (`backupWriter.ts`, seit 2026-11-30 im Host-Prozess statt eines eigenen Skripts), ausgelöst von den Zielen in der App (unten): eine datierte Generation `stageboard-JJJJ-MM-TT_HHMM/` (Datenbank-Dump je Band mit allen Blatt-Revisionen, Anhängen und Lösch-Markern, `data.tar.gz`, `certs.tar.gz`, `manifest.json`), die neuesten `keep` bleiben. Das Ziel darf nicht im Datenordner und nicht auf derselben Platte wie die Daten liegen. Fehlt das Ziel oder schlägt etwas fehl, steht der Grund im Status der App (Geräte → Host) und im Journal.
- **Vertraulich:** Eine Generation enthält den Android-Signierschlüssel, den privaten TLS-Schlüssel und die Prüfwerte aller Logins und Admin-PINs (Dokumente jeder Band-Datenbank) - wer sie hat, kann App-Updates signieren und sich als Host ausgeben. Das Backup-Medium wie einen Schlüsselbund behandeln (nicht in eine geteilte Cloud, nicht offen herumliegen lassen).
- **Ziele in der App (Marco, 2026-10-08):** Unter **System → Backup** legt ein Admin der aktiven Band ein oder mehrere Ziele an - **Ordner** (USB-Stick, zweite Platte, ZFS-Dataset, vom System eingehängte NAS-Freigabe) oder **NAS über Netzwerk** (SSH/rsync mit dem eigenen Schlüssel des Servers, `<STATE_DIR>/backup-ssh/`; der öffentliche Schlüssel steht in der App und kommt auf der NAS in `~/.ssh/authorized_keys`; unveränderte Backing-Tracks werden per `--link-dest` als Hardlinks auf die vorige Generation abgelegt). Je Ziel: täglich zu einer Uhrzeit, beim Einstecken (wenn die letzte Sicherung älter als ein Tag ist), wie viele Generationen bleiben, "Testen" und "Jetzt sichern". Der Host führt das selbst aus (`node-host/src/backup.ts`, prüft alle 30 s, nie während ein Song läuft, immer nur eine Sicherung gleichzeitig) und schreibt sie selbst (`backupWriter.ts`). Ziele und Stand liegen in `<STATE_DIR>/backup-targets.json` / `backup-target-status.json`. Kein eigener systemd-Timer mehr. SMB-Freigaben hängt der Server bewusst nicht selbst ein (bräuchte root) - dafür die NAS vom System einhängen lassen oder SSH nehmen.
- **Wiederherstellen:** `npm run backup:restore -w node-host -- <generation> <datenbank|--all> [--force]` (der Host muss laufen; er macht die Arbeit selbst) legt die Datenbank an, setzt die Zugriffsregeln zurück und schreibt alle Dokumente mit ihren gespeicherten Revisionen (Geräte, die die Band noch haben, synchronisieren einfach weiter). In eine nicht leere Datenbank nur mit `--force`. Dateien: Host stoppen, `data.tar.gz`/`certs.tar.gz` an Ort und Stelle entpacken, starten. Getestet am 2026-10-05 gegen eine Wegwerf-Datenbank: alle Datenbanken mit gleicher Dokument-, Lösch- und Revisionszahl wie das Original.

## 0b3. Notfall: kein Admin kommt mehr in die Band (#70)

Wenn niemand mehr als Admin in eine Band kommt (alle Geräte abgemeldet, PIN vergessen, kein anderer Admin da für „Passwort zurücksetzen“): **am Host selbst** (Shell/SSH) im Repo-Ordner

```bash
cd ~/stageboard-deploy
npm run admin:reset -w node-host                              # Bands anzeigen
npm run admin:reset -w node-host -- "<Band>"                  # Mitglieder (Admins markiert)
npm run admin:reset -w node-host -- "<Band>" "<Name>"         # neue 4-stellige PIN für einen Admin
npm run admin:reset -w node-host -- "<Band>" "<Name>" --make-admin   # kein Admin mehr übrig: Mitglied wird Admin
```

Band per ID oder genauem Namen, Mitglied per ID oder Name (Groß-/Kleinschreibung egal). Die PIN wird einmal angezeigt; danach in der App der Band beitreten, Namen wählen, PIN eingeben und unter Einstellungen eine eigene PIN setzen. Nach 5 Fehlversuchen ist ein Konto einige Minuten gesperrt (warten oder `systemctl --user restart stageboard`). Die Arbeit macht der laufende Host (`POST /host/admin/run`, nur vom Host-Rechner selbst und nur mit dem Host-Admin-Login aus §0b1); der Befehl braucht kein Netz und öffnet keinen Zugang über die App.

## 0b4. Stem-Trennung auf dem Host (Plugin „Spuren trennen“, #9)

Optional (Marco 2026-10-15: schwer, nicht jede Band braucht es) – nur mit installiertem Plugin `stem-separation` nimmt der Server Trenn-Aufträge an, und der Song-Editor bietet „Spuren trennen“. Die Arbeit macht ein Python-Skript (`packages/node-host/scripts/stem_separate.py`, Demucs) in einer eigenen virtuellen Umgebung, ~1,1 GB plus Modelle:

```
python3 -m venv ~/stageboard-data/stems/venv
~/stageboard-data/stems/venv/bin/pip install torch torchaudio --index-url https://download.pytorch.org/whl/cpu
~/stageboard-data/stems/venv/bin/pip install demucs numpy av
```

- Pfad: `$STAGEBOARD_STATE_DIR/stems/venv/bin/python`, abweichend per `STEMS_PYTHON`. Fehlt er, installiert sich das Plugin trotzdem, „Testen“ und jeder Auftrag melden es.
- **Kein `ffmpeg` nötig:** Auf dem Laptop gibt es kein `ffmpeg`-Programm (nur die Bibliotheken für GStreamer); PyAV (`av`) bringt seinen Decoder selbst mit und liest WebM/Opus, MP3, M4A, WAV.
- Modelle (`htdemucs` 4 Spuren, `htdemucs_6s` 6 Spuren) lädt Demucs beim ersten Lauf von Hugging Face (`~/.cache/huggingface`).
- Dauer auf dem Ryzen 7 8845HS: 2:50-Song ~45 s (4 Spuren) / ~50 s (6), 7 Kerne, ~2 GB RAM. Ein Auftrag nach dem anderen (Job-Warteschlange `asyncJobWatcher.ts`).
- Ergebnis: je Spur eine WebM/Opus-Datei (256 kbit/s, 48 kHz, Pegel wie im Mix – geklemmt, nicht skaliert; MP3 verlor die Höhen der Summe und lief 25 ms zu spät, 2026-10-15) im Audio-Speicher, als Track `kind: 'stem'` mit `parentTrackId`; wird nicht auf jedes Gerät geladen und nie als Backing-Track gewählt. Erneutes Trennen ersetzt die Spuren desselben Tracks.

## 0c. Native Android-App (Capacitor, #348)

Die Browser-PWA lässt sich auf Handys nicht installieren (Chrome installiert nur von Origins mit *vertrauenswürdigem* Zertifikat, der Host hat ein selbstsigniertes). Die App ist derselbe React-Build in einer Capacitor-Hülle (`packages/stage-pwa/android`, `capacitor.config.ts`), die UI steckt im APK.

* **Pairing statt Origin:** Die App-Origin ist `https://localhost`, die Server-Adresse kommt aus dem Einladungs-QR-Code (`?ws=&code=&fp=`) oder einer eingetippten Adresse (`lib/native.ts`, `JoinBandView`).
* **Zertifikat per Fingerprint:** `HostTrustPlugin.java` merkt sich pro Host den SHA-256-Fingerprint (aus dem QR-Code bzw. nach Bestätigung), `PinnedWebViewClient.java` akzeptiert nur exakt dieses Zertifikat - für alle Anfragen (API, Datenbank-Sync, SSE, Audio; am Samsung-Handy geprüft). Der Server meldet seinen Fingerprint in `GET /server-info` (`certFingerprint`) und erlaubt `https://localhost` per CORS.
* **Toolchain (nur im Home-Verzeichnis, kein sudo):** JDK 21 unter `~/.local/share/jdk/current`, Android-SDK unter `~/Android/Sdk` (Platform 36, Build-Tools).
* **Release-Build:** `./scripts/build-android-app.sh` - Versionsnummer = Anzahl Commits (`git rev-list --count HEAD`, steigt auf `main` immer), baut Web + APK, signiert und legt `stageboard.apk` + `version.json` nach `~/stageboard-data/app` (`STAGEBOARD_APP_DIR`). Der Server liefert das unter `/app` (Download-Seite), `/app/stageboard.apk`, `/app/version.json` aus (`appDownload.ts`).
* **Signierschlüssel:** `~/stageboard-data/android/release.jks` + `keystore.properties` (Passwort, nur für den Benutzer lesbar, nie im Repo). **Jedes Update muss mit genau diesem Schlüssel signiert sein** - geht er verloren, lassen sich die installierten Apps nicht mehr aktualisieren (nur deinstallieren und neu einrichten). Deshalb beide Dateien zusätzlich auf ein zweites Medium sichern (siehe "Noch offen" oben).
* **Updates in der App:** Beim Start fragt die App `/app/version.json`; ist der Server neuer, erscheint unten eine Leiste "Neue App-Version …" (`AppUpdateBanner`), außerdem System → Einstellungen → App → "Nach Update suchen". Die App lädt das APK selbst über das gepinnte Zertifikat (`HostTrustPlugin.downloadAndInstall`) und öffnet den Android-Installer; beim ersten Mal fragt Android einmalig, ob StageBoard Apps installieren darf.
* **Erstinstallation:** Einladungs-QR mit der normalen Kamera scannen öffnet im Browser die Beitritts-Seite; auf Android zeigt sie "StageBoard-App für Android installieren" (`/app`) - einmal "Trotzdem fortfahren" für den Download. Danach in der App denselben QR-Code scannen.
* **Debug-Builds** (`./gradlew assembleDebug` in `android/`, Aufs Gerät: `adb install -r <apk>`) sind seit 2026-10-15 eine **zweite App** neben der echten: `de.stageboard.app.dev`, „StageBoard Dev“, oranges Icon, eigener Speicher und eigene Kopplung mit dem Host. Sie blockieren die Updates der echten App also nicht mehr (vorher: gleiche App-ID, andere Signatur und höhere Versionsnummer - „Paket offenbar ungültig“). Ohne `VITE_APP_VERSION_CODE` gebaut zeigt sie „Entwicklungs-Build“ und bietet kein Server-Update an. Beim Spielen nur eine der beiden Apps offen haben, sonst kommen Klick und Ansagen doppelt. Die Web-Oberfläche für die Dev-App mit `VITE_DEV_APP=1 npm run build -w stage-pwa` bauen: nur dann bietet System → Plugins die Test-Plugins an (Mock Mixer, Mock Lighting, Mock Backup - sie tun nichts außer mitzuschreiben); die echte App und der Browser bieten sie nicht an, schon installierte tragen dort das Schild „Test“ (System-Aufräumen, 2026-10-16).

## 1. Die Logging- & Debug-Strategie (Home Assistant Style)
Um bei zig parallelen Plugins den Überblick zu behalten, reicht ein einfaches `console.log` nicht aus. Wir nutzen Structured Logging (z.B. mit Pino oder Winston im Backend).

* **JSON-Format & Metadaten:** Jeder Log-Eintrag wird als JSON gespeichert und bekommt zwingend Metadaten angeheftet: Zeitstempel, Loglevel (DEBUG, INFO, WARN, ERROR), `source` (Core oder Name des Plugins) und eine `correlation_id` (um Events über mehrere Stationen zu verfolgen).
* **Die Live-Debug-Console:** Das Frontend (PWA) bekommt – versteckt hinter einem Entwickler-Menü – eine Live-Konsole (wie bei Home Assistant). Hier laufen die Logs aller verbundenen Geräte und Plugins in Echtzeit auf.
* **Plugin-Sandboxing:** Stürzt ein schlecht programmiertes Community-Plugin ab, darf das nicht den Core (Host) mitreißen. Plugins laufen isoliert (z.B. in separaten Worker-Threads). Der Core fängt den Crash ab, deaktiviert das Plugin automatisch, schreibt einen FATAL-Log und hält die restliche Show am Laufen.

### 1a. Live-Tablet-Debugging (bis die Live-Debug-Console existiert)

Manche Bugs zeigen sich nur auf dem Tablet - Touch-Drag-Timing, Geometrie bei echten
Bildschirmgrößen, Dinge, die sich am Laptop nicht reproduzieren lassen (siehe
[[stageboard-lan-testing]] für das LAN-Setup selbst). Bis es die oben skizzierte
Live-Debug-Console gibt, hat sich dieses Vorgehen bewährt und sollte für neue
tablet-only Bugs wiederverwendet werden:

1. **Togglable Debug-Logger pro Feature**, nicht dauerhaft aktives `console.log`. Muster
   siehe `packages/stage-pwa/src/lib/gridDebug.ts`: ein `localStorage`-Flag
   (`sb:debug:<feature>`), aus für normale Nutzung, und ein `gridLog(...)`-Wrapper mit
   festem `[grid]`-Tag-Präfix, den man an den relevanten Stellen (State-Übergänge,
   die interessante Zwischenwerte einer live laufenden Berechnung) platziert. Für ein
   neues Feature dieselbe Datei kopieren/anpassen statt eine gemeinsame Abstraktion zu
   bauen - der Tag-Präfix ist es, was das Filtern später erlaubt.
2. **Tablet per adb verbinden:** USB-Debugging in den Android-Entwickleroptionen aktivieren,
   Kabel anschließen, am Tablet den "USB-Debugging erlauben?"-Dialog bestätigen. Zeigt
   `adb devices` das Gerät als `no permissions (missing udev rules?)` statt `device`, fehlt
   eine udev-Regel für die Vendor-ID (per `lsusb` ermitteln): eine Zeile wie
   `SUBSYSTEM=="usb", ATTR{idVendor}=="<vendor-id>", MODE="0666", GROUP="plugdev"` nach
   `/etc/udev/rules.d/51-android.rules`, dann `sudo udevadm control --reload-rules && sudo udevadm trigger`
   und neu einstecken. (`sudo` braucht ein echtes Terminal - der `!`-Präfix in Claude Code
   liefert keins, dafür also ein eigenes Terminal-Fenster nutzen.)
3. **CDP-Port weiterleiten:** `adb forward tcp:9222 localabstract:chrome_devtools_remote` -
   danach ist die Chrome-DevTools-Protocol-Schnittstelle des Tablet-Chrome unter
   `localhost:9222` erreichbar, ganz ohne die `chrome://inspect`-GUI.
4. **`scripts/tablet-debug.mjs`** treibt das von dort aus:
   * `node scripts/tablet-debug.mjs list` - offene Tabs auf dem Tablet auflisten.
   * `node scripts/tablet-debug.mjs eval "5173" "localStorage.setItem('sb:debug:grid','1'); location.reload()"` -
     das Debug-Flag setzen und neu laden, ohne das Tablet in die Hand zu nehmen.
   * `node scripts/tablet-debug.mjs watch "5173" out.txt grid` - den Live-Log-Stream des
     Tablets (gefiltert auf das Tag) mitschneiden, während der Bug am Gerät reproduziert wird.
5. **Reproduzieren lassen, Log lesen.** Die Person am Tablet triggert das Problem; das
   mitgeschnittene Log zeigt den genauen Frame-für-Frame-Zustand - oft aussagekräftiger
   als eine Bildschirmbeschreibung, gerade bei Timing-/Reihenfolge-Bugs.

Damit ließ sich z.B. ein Widget-Resize-Flackern beim Drag-and-Drop (Kompaktierung, die auf
jedem Drag-Frame neu und ohne Gedächtnis an den letzten Frame gelöst wurde, plus ein
`compactType`-Detail von react-grid-layout, das den Aktiv-Widget selbst verschob) direkt am
Gerät nachvollziehen, statt raten zu müssen.

### 1b. Device tools (`tools/`, #793)

Scripts for the test devices live in [`tools/`](../tools/README.md): `cdp` (evaluate, navigate, screenshot in the app's WebView over adb or any CDP port), `device` (install an APK, volume per device, wake, info), `night-test` (locked screen, #724/#789), `phone-check` (headless Chrome at phone size), `stage-map-harness` (the stage map in a browser without a server), `measure` (click/track offset, crosstalk, silence after unplugging) and `server/deploy-ref.sh` (run the Host from another ref for a test). Device serials go into the git-ignored `tools/devices.json`.

## 2. Testing-Strategie (Hardware-Abstraktion)
KI-Entwicklung funktioniert am besten mit Test-Driven Development (TDD). Die Herausforderung: Die KI (und die CI/CD-Pipeline) hat physisch keinen Kemper-Amp und kein Soundcraft-Mischpult angeschlossen.

* **Interface-First (Ports & Adapters):** Das System muss zwingend nach der Hexagonalen Architektur aufgebaut sein. Der Kern kommuniziert nie direkt mit einem USB-Port, sondern immer nur über ein Interface (z.B. `IMidiSender`).
* **Hardware-Mocks (Dummys):** Für jedes Plugin schreiben wir zuerst einen Mock. Beispiel: Das Pult-Plugin bekommt einen simulierten Endpunkt, der einfach nur mit `{ status: "ok", volume: 5 }` antwortet. So können Claude und die automatischen Tests das In-Ear-Routing überprüfen, ohne dass ein echtes Mischpult im Raum steht.

## 3. KI-Entwicklung: Der MCP-Server (Model Context Protocol)
Um Claude Code effektiv als Co-Developer einzusetzen, bauen wir einen internen MCP-Server (nur für die Entwicklungsphase). Dieser Server gibt Claude kontextbezogene "Augen und Hände" in unserem Projekt.

**Mögliche MCP-Tools für Claude:**
Claude bekommt über den MCP-Server Zugriff auf folgende Werkzeuge:
1. `read_plugin_schema()`: Claude kann das standardisierte JSON-Schema (die API-Vorgabe) für neue Plugins auslesen, um zu wissen, wie er ein neues bauen muss.
2. `fetch_latest_logs(level="ERROR")`: Wenn du Claude sagst: "Das MIDI-Plugin crasht", ruft Claude selbstständig dieses Tool auf, holt sich die letzten Error-Logs aus dem Backend und analysiert den Stacktrace.
3. `simulate_trigger(event="midi_pedal_press", payload=...)`: Claude kann einen virtuellen Fußtritt in das System injizieren, um zu testen, ob der Timecode korrekt reagiert.
4. `run_test_suite(target="core/timecode")`: Claude schreibt Code und feuert danach selbstständig dieses Tool ab, um zu prüfen, ob er etwas kaputt gemacht hat.

## 4. Vorgehensweise & Struktur für die KI-Generierung
Damit die KI nicht halluziniert oder sich in Spaghetticode verheddert, braucht sie strikte Leitplanken:

* **Strikte Typisierung (TypeScript & Zod):** Jede Kommunikation zwischen Core und Plugins muss über validierte Zod-Schemas laufen. Wenn die KI ein Plugin schreibt, das ein falsches Datenformat sendet, wirft Zod sofort einen Fehler, den die KI über den MCP-Server auslesen und korrigieren kann.
* **Modularer Aufbau (Kleine Dateien):** KI-Modelle haben begrenzte Kontext-Fenster. Ein Plugin darf keine 3000-Zeilen-Datei sein. Logik (Was passiert?), State (Wie speichere ich es?) und I/O (Wie sende ich es an Hardware?) müssen in winzige, separat testbare Dateien zerlegt werden.

**Der Prompt-Workflow:**
1. Du sagst: "Schreibe ein Plugin für das Behringer X32."
2. Claude (via MCP): Liest das Core-Interface `IPlugin`, liest das Mock-Schema für Audio-Router.
3. Claude: Erstellt zuerst die Tests (`x32_plugin.test.ts`).
4. Claude: Implementiert die Logik.
5. Claude (via MCP): Führt die Tests aus, sieht einen Fehler, korrigiert ihn selbstständig und präsentiert dir das fertige Plugin.

## 5. GitHub als Zentrale & Claude Code Integration
Das gesamte Projektmanagement, die Versionierung und die Plugin-Verwaltung finden strikt auf GitHub statt. Dies ist nicht nur für die Open-Source-Community essenziell, sondern auch der wichtigste Hebel für die Entwicklung mit KI:

* **Direkter Repo-Zugriff:** Claude (z.B. über die `claude-code` CLI) läuft lokal in deiner Entwicklungsumgebung und hat direkten Lese- und Schreibzugriff auf das geklonte GitHub-Repository.
* **Issue-Driven Development:** Du erstellst Anforderungen als GitHub Issues. Du gibst Claude den simplen Befehl: "Setze Issue #42 um". Claude analysiert das Issue, sucht die relevanten Dateien im Repo, schreibt den Code, führt die lokalen Tests aus und erstellt selbstständig einen Git-Commit.
* **CI/CD Integration:** Das Repository nutzt GitHub Actions. Sobald Code gepusht wird, laufen Linter, Typ-Checks und Tests. Claude kann als Agent auf diese Pipeline-Ergebnisse reagieren und Fehler selbstständig nachbessern, bevor ein Pull Request für ein neues Plugin in den Core gemerged wird.

## 6. Language (decided 2026-11-10, #785)

Everything in the repository and the issue tracker is written in **English**: code, comments, commit messages, PR titles and bodies, issues, docs, README. The reason: the add-on model (docs/32) invites contributors from outside, and a mixed tracker (older issues English, newer German) is the first thing they see. Conversations with the maintainer may be in German; what lands in the repo is English.

- UI strings stay in the i18n files, `de` and `en` both maintained.
- Existing German docs (docs/01–docs/31) are translated **when they are next touched**, one PR per doc, docs/32 first; new docs are written in English. The index in CLAUDE.md gives every doc an English summary already.
- Commit messages: `<area>: <what changed>`, English, with the issue number.
- Quoted decisions keep their original German wording only where the exact words matter.
