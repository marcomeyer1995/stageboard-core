# Devices, network and roles - three layers

Concept, 2026-12-13 (Marco). All seven questions of §5 decided the same day.

Trigger: #1082 ("the device that is to become host confirms") led to a button on the device ("This device becomes the host", parked on
the branch `host-on-device-1082`). Marco: think the concept through again and define it clearly - separate the technical layer from the
logical one; the host is only a role of a StageBoard device; every device has capabilities, and the devices must know of each other.

## 1. The three layers

| Layer | Question | Who answers it |
|---|---|---|
| **1. Network** | Are the devices in one network? | Not StageBoard: an access point (the venue's, the band's own) or the hotspot of one of the devices. StageBoard assumes it. |
| **2. Visibility** | Which StageBoard devices are here, and what can each of them do? | Every device says it about itself, and every device hears it from all others. |
| **3. Roles** | Who is host, who backup, who master, who plays what? | The band, on the stage map (admins), from the devices layer 2 shows. A role is a choice, not a property of a device. |

Today the layers are mixed: a device becomes visible only when it already plays the host role, so a role has to be started before
anyone can see the device - which is why addresses are typed on the stage map and why #1082 needed a button on the device.

## 2. What exists today (from the code)

- **Announcing:** only a running host answers mDNS for `_stageboard._tcp` (`node-host/src/mdnsResponder.ts`; the tablet host the same
  natively) - name, address, port and certificate fingerprint in TXT. The apps browse for it ("Suchen", the desktop app's
  `discovery.ts`).
- **Capabilities:** a device reports what it can to its **host** (`device-info/report`, presence), and the host reports its own
  capabilities; other devices see them only through the host.
- **Roles:** the band's host list (`band-settings` → `hosts`, primary and backup, §6e of docs/25) is written on the stage map by typing
  an address; the host behind it is asked who it is (`/host/look-up`).
- **Trust:** certificate pinning per host in the app, the fingerprint in the band's host list; band data only with a login of the band.

## 3. Proposal

### Layer 1 - network (decided 2026-12-13)
*Marco:* StageBoard helps with the network inside the app, so nobody has to leave it for the system settings. A page "Network" with:

- **status:** network name, signal, internet yes/no, Wi-Fi or cable;
- **networks around:** the list of Wi-Fi networks, connecting through the system's own dialog (Android 10+ lets an app propose a network
  and asks the person once; the Wi-Fi panel opens as an overlay over the app);
- **a hotspot for the band:** a network with a **fixed name and password** (no internet, only for StageBoard), shown as a QR code that
  the other devices scan to join - on Android a Wi-Fi Direct group (#1183), on a computer its own hotspot.

What the platform does not allow is opened as an overlay, not done behind the person's back:

| | Android | Desktop app |
|---|---|---|
| status | yes | yes |
| list of networks | yes (location permission; the system throttles frequent scans) | yes |
| connect | only with the system's confirmation (network suggestion / specifier) | yes |
| the normal tethering hotspot with a fixed name | no (system apps only) | Windows yes, Mac hardly |
| a local-only hotspot for StageBoard | yes - but name and password are chosen by Android, per start (not used since #1183) | - |
| a Wi-Fi Direct group with a fixed name (`DIRECT-xy-…`) | yes, Android 10+, no dialog - the band hotspot since #1183 | - |

Joins #1087 (choose Wi-Fi or cable and stay on it).

**Built (#1133, Android app):** System → This device → Host & connection → Network (`NetworkSettings.tsx`, `NetworkPlugin.java`): the
status line, "Find networks" (connecting through Android's Wi-Fi panel), a hint with a button when location is off (without it Android
names no network and lists none), "Open hotspot" (local-only, name, password and a Wi-Fi QR code), "Join band hotspot" (Android 10+:
`WifiNetworkSpecifier`, the app is bound to that network and stays on it). Measured 2026-12-14: the **Fire has no hotspot at all** (Fire
OS ships no hostapd; Android 9 switches the Wi-Fi off to try - the app switches it on again and says so); Android 9 also cannot join
from the app, the system's Wi-Fi settings do it there. The Xiaomi phone (Android 16) opens it on 2.4 GHz and stays in its own Wi-Fi
meanwhile; the Fire joined and stayed 24 min without internet, ping 3-26 ms. **Android's NSD neither announces nor listens on the
interface of a hotspot the device opened** (only on networks it is a client of) - the hotspot's owner was invisible there. So the app
runs a small mDNS responder of its own on that interface while the hotspot is open (`HotspotMdns.java`): it answers for the device
announcement and the host service, announces changes, asks for `_sbdevice._tcp` every 20 s and reports what it hears like NSD does.
Measured: the Fire lists the Xiaomi, the Xiaomi hears the Fire. Not measured yet: range, more devices, battery (the phone was on USB),
the host service on the hotspot with a running tablet host.

**Changed (#1183, Android app): the band hotspot is a Wi-Fi Direct group with a fixed name.** Android's local-only hotspot gets a new
name and password at every start, and a public app cannot set them (SDK 36: `SoftApConfiguration.Builder` offers only `setChannels`) -
so it could never be the band's lasting network. `WifiP2pConfig.Builder` can (Android 10+): the app opens a group named
`DIRECT-SB-StageBoard-XXXX` with a password, both made once and kept on the device (`SharedPreferences`), 2.4 GHz. Other devices see
it as an ordinary Wi-Fi network. The group outlives the app (the system holds it; the app takes it up again after a restart) and ends
when it is closed, Wi-Fi goes off or another app takes Wi-Fi Direct. Measured 2026-12-18 with the Xiaomi phone as owner: opens
without a dialog, the Xiaomi stays on the home Wi-Fi meanwhile; Redmi, Lenovo and Galaxy S26 joined at once (3 clients), the Fire
(Android 9) joins from its Wi-Fi settings; same name after closing and opening again; after a force-stop the app found its group
again. **The group owner passes no multicast on to its clients**: clients heard nobody but themselves. `HotspotMdns` now also sends
every packet unicast to each device heard in the last 75 s and passes on what one client sends to the others - then owner and
clients all heard each other (Xiaomi, Redmi, Fire). A device that does not stay on the group (the Fire, or a join from the system
settings) goes back to a network with internet when the group was away and does not return by itself; a join from the app stays
(#1087). Not measured yet: 5+ clients, other phones as owner, battery, range.

**Built (#1087, Android app): staying on the band's network.** The chosen network - a band hotspot joined from the app, or the cable
("Stay on the cable" when an Ethernet network is there) - is kept by `NetworkPlugin.java` (SharedPreferences: localStorage lost a late
write when the app was killed) and requested again when the app starts, before the page loads. A request for a named Wi-Fi is not
served again once its network was lost, so the app asks anew after a loss; Android remembers the person's yes for this app and network,
so that happens without a dialog. While the chosen network is gone the status bar shows the fault "Band network gone" (every mode).
Measured on the Xiaomi phone with the Linux laptop's hotspot: bound after one confirmation; after a restart bound again by itself;
Wi-Fi off → "Band network gone", on → bound again 6 s later; hotspot closed and opened again → bound again ~10 s after it was up; no
dialog popped up while the hotspot was gone. Not tried: the cable (no test device has one).

**Built (desktop app):** the same page (`NetworkSettings.tsx`; `packages/desktop/src/network.ts` with the system's tools - `netsh` and
PowerShell/WinRT on Windows, `nmcli` on Linux, `networksetup`/`system_profiler` on a Mac). Tapping a listed network asks for its password
and joins it. The hotspot keeps **one name and password** (made once, `StageBoard-XXXX`, kept in the app's settings): devices that joined
once come back by themselves - unlike Android's local-only one. Windows: its mobile hotspot through `NetworkOperatorTetheringManager`,
sharing the internet connection or, without one, any connected profile; the "switch off when nobody is connected" timeout is turned off.
Linux: NetworkManager's hotspot on the Wi-Fi device (the computer leaves its Wi-Fi for it). A Mac opens none (Internet Sharing needs a
second connection and admin rights) and says so; a computer without Wi-Fi shows only its status. The devices nearby are announced and
heard in the hotspot too, and so is the computer's host (`_stageboard._tcp`, node-host answers on the LAN only).

Measured 2026-12-15 on real Wi-Fi hardware: **Windows 10** (ThinkPad, Intel AC 7265) - status ~1.5-2.5 s, the hotspot opens in ~2 s with
and without internet (`192.168.137.1`), a phone joins, both hear each other (phone ↔ computer, ~3-10 ms); **Linux** (IdeaPad,
NetworkManager) - the hotspot opens in ~2 s, a phone joins and both hear each other, closing it returns to the home Wi-Fi, joining from
the list works (after a rescan when NetworkManager's last scan missed the network). Windows' firewall: the hotspot adapter has no network
profile and counts as **public** (so may the home Wi-Fi), so "Allow" must cover public networks - the hint says to tick both boxes.
Linux's hotspot on the IdeaPad (MediaTek MT7922, `mt7921e`) does not get multicast from the access point to the phone - the computer
heard the phone, the phone never heard the computer; so on its own hotspot the app also sends every mDNS answer unicast to the devices
heard there lately (port 5353), and the phone finds the computer within seconds.
Found on the way, Android side: `NsdManager` discovery listens on the networks there were when it started - after joining the hotspot
it hears nothing there until it restarts (fixed separately: it restarts on every Wi-Fi change). The Xiaomi phone stays on the home Wi-Fi
too (a second Wi-Fi connection), so it hears devices in both networks. Not tried: a Mac.

### Layer 2 - every device announces itself
Every open StageBoard app announces itself on the network with the same mechanism a host uses today (mDNS / DNS-SD; Android has it
built in as NSD, the desktop app and node-host already have it) - an ARP for StageBoard devices. Per device:

- **who:** device id, device name, app version, address and certificate fingerprint (if it can serve);
- **what it can do:** its capabilities - can be a host, can be a Headless Host, audio outputs, MIDI, a camera/microphone for
  calibration, battery or mains, …;
- **its state:** the role it has right now (host / backup / none) and for which band.

Every device listens and keeps a list of the devices around it. *Decided 2026-12-13 (Marco):* that list is **not** drawn into the stage map by itself - it is where the map's "add a device" offers what is around; an admin places a device on the map. The System pages show the list too; nothing is typed. *Decided 2026-12-13 (Marco, option 2):* devices of the band already appear on the map by themselves (as today); a device
heard nearby that is **not in the band** is listed greyed out with "not in the band - join with the band code or QR code"; it cannot be
added until it has joined the usual way. No invitation from the map.

**Privacy:** a venue's Wi-Fi is shared with strangers. So the announcement carries no band names and no people, only ids (a band
appears as an opaque id that only the band's own devices can match). Names come from the band data, which only members hold.

**Trust:** an announcement is a hint, not proof. Becoming a band's host still goes through what exists - the band code checked with the
primary, the fingerprint stored in the band's host list, pinning in the app.

**Where mDNS does not get through:** guest networks and access points with "client isolation" block multicast; a browser tab cannot use
mDNS at all. Fallback: the host passes on the list of devices that are signed in with it (it knows them from presence already). Without
host and without multicast, a device sees nobody - that is a layer-1 problem and the app says so.

### Layer 3 - roles from the visible devices
The stage map shows the devices of layer 2 with their capabilities. An admin picks "host" and "backup" from those that can host. The
chosen device takes the role on its own when it sees itself named in the band's host list (it holds the band's data) - no button on the
device, no address, no confirmation dialog. The host module is part of every app (docs/25 §6e: "a module in the base package, switchable
by configuration"); the role switches it on and off.

What this replaces: typing an address on the stage map, the manual "Start host" switch as the way in (#947), and the buttons parked on
`host-on-device-1082`.

**Built (#1132, Android app):** the rule is `stage-pwa/src/host/hostRoleRule.ts` - the host runs while "This device may become host" is
on and the device is named in the band's host list (`hostId` = its device id) or is paired with itself (it founded the band);
`followHostRole()` in `localHost.ts` applies it at start and on every change. A device that may become host announces `host` with its
host port and certificate fingerprint (TXT `hp`, `fp`); the stage map (`HostRole.tsx`) offers the devices at a box that do, the own
device included, and saves address, port and fingerprint from the announcement. Typing an address stays only at a host computer when
nothing is heard (a browser tab, a network that blocks announcements). Switched off while host, the host stops after a confirmation; a
founder stays paired with itself and comes back when switched on again.

**Built (desktop app):** the computer announces itself and listens like the Android app, host or not (`packages/desktop/src/nearby.ts`,
mDNS on 5353 in the main process; the page decides what is announced, `lib/devicesNearby.ts` talks to either). Listening on 5353 makes
Windows ask about its firewall once; the app says beforehand what to choose (once per install - the same answer covers a host's port).
Its host runs under the app's device id (`STAGEBOARD_HOST_ID`), so the computer is one device on the map, and follows the same rule
(`host/followRole.ts`, `host/desktopHost.ts`); a host that ended by itself starts again. The tray's "This computer is the host" and the
Start/Stop button are gone - the app shows "This device may become host" like the tablet. node-host started by the app does not announce
the device a second time (`STAGEBOARD_DEVICE_ANNOUNCE=off`); the Headless Host still does.

## 4. What changes for existing pieces

| Piece | Then |
|---|---|
| `mdnsResponder.ts` / the tablet's native responder | announce every device, not only a host; more TXT fields (capabilities, role, band id) |
| "Suchen" (pairing) | becomes the device list of layer 2, filtered to hosts |
| Stage map host roles (`HostRole.tsx`) | choose from the list instead of typing an address |
| "This device as host" switch | goes (decision 6); replaced by "This device may become host" (decision 5) |
| #1082 host code of the Headless Host | stays: the Headless Host serving another band still needs it (it has no screen and no band data of the new band) |
| #1116 "active band" of a host | unchanged question, but the list makes visible which band a host serves right now |

## 5. Open decisions

1. ~~Layer 1 out of StageBoard's hands?~~ **Decided 2026-12-13:** StageBoard helps inside the app (status, networks, a hotspot for the band) - §3.
2. ~~Every device announces itself?~~ **Decided 2026-12-13:** yes, every open app announces itself. A device heard on the network does **not** appear on the stage map by itself: it is offered in the list of devices that can be **added** to the map ("devices around"); an admin places it.
3. ~~What is announced?~~ **Decided 2026-12-13:** device name, app version, capabilities and current role are public on the network; band names and people are not - a band appears only as an opaque id its own devices can match (§3, layer 2).
4. ~~Fallback through the host?~~ **Decided 2026-12-13:** yes - where announcements do not get through, the host passes on the devices
   signed in with it. A device alone cannot tell "alone" from "isolated", so a hint appears **only on evidence**: a device the band knows
   is present (host, presence, band data) but its announcement does not arrive (multicast blocked), or both reach the host/router but
   not each other (a short direct connection test: client isolation) - then e.g. "The network blocks the connection between Fire and
   Xiaomi". A solo musician never sees a hint; an empty "add a device" list just says "No devices nearby" next to the hotspot offer.
5. ~~A role taken without a question on the device?~~ **Decided 2026-12-13:** yes - an admin names it on the map and the device takes
   the role by itself and shows clearly that it is host now (status bar). Plus a switch on the device, **on by default**: "This device
   may become host". Switched off, the device announces that it cannot be host right now and the map does not offer it - its owner can
   block it without asking anyone.
6. ~~The manual host switch?~~ **Decided 2026-12-13:** "Start host" and "Stop host" go entirely. The #962 case (an empty tablet as host,
   a phone founds the first band on it) no longer arises since 2026-12-07: a band is founded on the founding device, which becomes its
   host; a Headless Host runs by itself. A device is host when it founded the band itself, or the stage map names it host or backup -
   and only while "This device may become host" is on.
7. ~~Order?~~ **Decided 2026-12-13:** (1) visibility - every device announces itself, "add a device" lists the devices nearby, host
   fallback, hints on evidence, nothing else changes; (2) roles - host and backup chosen from that list, the device starts its host by
   itself, "may become host", no "Start/Stop host", the parked #1082 code dropped; (3) the network page - status, networks, a hotspot
   for the band, after a short hotspot test on the Fire and the Xiaomi phone. One issue and one PR each.
