import { execFile } from 'node:child_process'
import { randomInt } from 'node:crypto'

/**
 * The network page on the desktop (docs/39 layer 1): what the computer is connected to, the Wi-Fi networks around, joining one, and a
 * hotspot for the band - with the system's own tools: `netsh` and PowerShell (WinRT tethering) on Windows, NetworkManager (`nmcli`) on
 * Linux, `networksetup`/`system_profiler` on a Mac. A Mac opens no hotspot: its Internet Sharing needs a second connection and admin
 * rights. The same shape as the Android plugin (stage-pwa lib/network.ts), so the page is one.
 */

export interface NetworkStatus {
  transport: 'wifi' | 'ethernet' | 'other' | 'none'
  internet: boolean
  ssid: string | null
  /** 0-4. */
  signal: number | null
  wifiOn: boolean
  permitted: boolean
  locationOn: boolean
  /** There is a Wi-Fi to list networks with. */
  canScan: boolean
  /** Joining is done by the app here: tapping a network asks for its password. */
  canJoin: boolean
  joinFromList: boolean
  /** 'fixed': a hotspot with a name and password of its own, the same every time; 'none': this computer opens none. */
  hotspotSupport: 'fixed' | 'none'
  hotspot?: BandHotspot
  joined: null
}

export interface BandHotspot {
  ssid: string
  password: string
}

export interface NearbyNetwork {
  ssid: string
  signal: number
  secure: boolean
}

/** Signal in percent → the 0-4 bars the page draws. */
export function barsOf(percent: number): number {
  return Math.max(0, Math.min(4, Math.round(percent / 25)))
}

/** The hotspot's name and password, made once per install: a name the band recognises, a password easy to type off a screen. */
export function newHotspot(random: (max: number) => number = randomInt): BandHotspot {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  const pick = (n: number) => Array.from({ length: n }, () => letters[random(letters.length)]).join('')
  return { ssid: `StageBoard-${pick(4)}`, password: pick(12).toLowerCase() }
}

// ---------- Linux: NetworkManager ----------

/** One `nmcli -t` line into its fields (`\:` is a colon inside a field). */
export function nmcliFields(line: string): string[] {
  const fields: string[] = []
  let current = ''
  for (let i = 0; i < line.length; i++) {
    const c = line[i]
    if (c === '\\' && i + 1 < line.length) current += line[++i]
    else if (c === ':') {
      fields.push(current)
      current = ''
    } else current += c
  }
  fields.push(current)
  return fields
}

/** `nmcli -t -f IN-USE,SSID,SIGNAL,SECURITY dev wifi list`: the networks, strongest first, one per name. */
export function parseNmcliNetworks(output: string): { networks: NearbyNetwork[]; current: { ssid: string; signal: number } | null } {
  const best = new Map<string, NearbyNetwork>()
  let current: { ssid: string; signal: number } | null = null
  for (const line of output.split('\n')) {
    if (!line.trim()) continue
    const [inUse, ssid, signal, security] = nmcliFields(line)
    if (!ssid) continue
    const percent = Number(signal) || 0
    if (inUse === '*') current = { ssid, signal: barsOf(percent) }
    const network = { ssid, signal: barsOf(percent), secure: Boolean(security && security !== '--') }
    const had = best.get(ssid)
    if (!had || had.signal < network.signal) best.set(ssid, network)
  }
  return { networks: [...best.values()].sort((a, b) => b.signal - a.signal || a.ssid.localeCompare(b.ssid)), current }
}

/** `nmcli -t -f DEVICE,TYPE,STATE,CONNECTION device`: the Wi-Fi device, and whether a cable is connected. */
export function parseNmcliDevices(output: string): { wifiDevice: string | null; wifiConnection: string | null; ethernet: boolean } {
  let wifiDevice: string | null = null
  let wifiConnection: string | null = null
  let ethernet = false
  for (const line of output.split('\n')) {
    const [device, type, state, connection] = nmcliFields(line)
    if (type === 'wifi' && !wifiDevice) {
      wifiDevice = device ?? null
      if (state === 'connected') wifiConnection = connection || null
    }
    if (type === 'ethernet' && state === 'connected') ethernet = true
  }
  return { wifiDevice, wifiConnection, ethernet }
}

// ---------- Windows: netsh and WinRT ----------

/** `netsh wlan show interfaces` (any language): the SSID and signal while connected - the keys "SSID" and "Signal" are not translated. */
export function parseNetshInterface(output: string): { ssid: string | null; signal: number | null; present: boolean } {
  const ssid = /^\s*SSID\s*:\s*(.+?)\s*$/m.exec(output)?.[1] ?? null
  const signal = /^\s*Signal\s*:\s*(\d+)\s*%/m.exec(output)?.[1]
  return { ssid, signal: signal !== undefined ? barsOf(Number(signal)) : null, present: /^\s*BSSID|^\s*SSID|^\s*GUID/m.test(output) }
}

/** `netsh wlan show networks mode=bssid` (any language): each network, with the strongest of its access points. */
export function parseNetshNetworks(output: string): NearbyNetwork[] {
  const networks: NearbyNetwork[] = []
  let current: NearbyNetwork | null = null
  let fieldsSeen = 0
  for (const raw of output.split('\n')) {
    const line = raw.trimEnd()
    const ssid = /^SSID \d+\s*:\s*(.*)$/.exec(line)
    if (ssid) {
      current = ssid[1] ? { ssid: ssid[1], signal: 0, secure: true } : null
      if (current) networks.push(current)
      fieldsSeen = 0
      continue
    }
    if (!current) continue
    const field = /^\s+([^:]+?)\s*:\s*(.*)$/.exec(line)
    if (!field) continue
    fieldsSeen++
    // The second field of a network is its authentication (Authentication / Authentifizierung / …): "Open"/"Offen" means none.
    if (fieldsSeen === 2) current.secure = !/^(open|offen|ouvert|abierta|aperta)$/i.test(field[2]!.trim())
    const signal = /^(\d+)\s*%$/.exec(field[2]!.trim())
    if (signal) current.signal = Math.max(current.signal, barsOf(Number(signal[1])))
  }
  const best = new Map<string, NearbyNetwork>()
  for (const n of networks) {
    const had = best.get(n.ssid)
    if (!had || had.signal < n.signal) best.set(n.ssid, n)
  }
  return [...best.values()].sort((a, b) => b.signal - a.signal || a.ssid.localeCompare(b.ssid))
}

const xml = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** A Windows Wi-Fi profile for `netsh wlan add profile`: WPA2-personal with the password, or open without one. */
/** A Mac's `networksetup -listallhardwareports`: its Wi-Fi device, and the devices of its wired ports (Ethernet, USB/Thunderbolt LAN). */
export function parseMacHardwarePorts(output: string): { wifi: string | null; wired: string[] } {
  let wifi: string | null = null
  const wired: string[] = []
  for (const [, port, device] of output.matchAll(/Hardware Port: (.+)\nDevice: (\S+)/g)) {
    if (/^(Wi-Fi|AirPort)$/.test(port)) wifi = device
    else if (/Ethernet|LAN/i.test(port)) wired.push(device)
  }
  return { wifi, wired }
}

export function windowsWifiProfile(ssid: string, password: string): string {
  const hex = Buffer.from(ssid, 'utf8').toString('hex').toUpperCase()
  const security = password
    ? `<authEncryption><authentication>WPA2PSK</authentication><encryption>AES</encryption><useOneX>false</useOneX></authEncryption><sharedKey><keyType>passPhrase</keyType><protected>false</protected><keyMaterial>${xml(password)}</keyMaterial></sharedKey>`
    : '<authEncryption><authentication>open</authentication><encryption>none</encryption><useOneX>false</useOneX></authEncryption>'
  return `<?xml version="1.0"?><WLANProfile xmlns="http://www.microsoft.com/networking/WLAN/profile/v1"><name>${xml(ssid)}</name><SSIDConfig><SSID><hex>${hex}</hex><name>${xml(ssid)}</name></SSID></SSIDConfig><connectionType>ESS</connectionType><connectionMode>auto</connectionMode><MSM><security>${security}</security></MSM></WLANProfile>`
}

/**
 * Windows' mobile hotspot from PowerShell (WinRT `NetworkOperatorTetheringManager`): `status`, `start` (name and password from the
 * environment, SB_SSID/SB_PASS) and `stop`. It shares a connection profile - the internet one when there is one, else any connected one,
 * so it can open on a stage without internet. Prints one line of JSON.
 */
export const WINDOWS_HOTSPOT_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
try {
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  $ext = [System.WindowsRuntimeSystemExtensions].GetMethods()
  $asOp = ($ext | Where-Object { $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation` + '`' + String.raw`1' })[0]
  $asAct = ($ext | Where-Object { $_.Name -eq 'AsTask' -and -not $_.IsGenericMethod -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncAction' })[0]
  function Await($op, [Type]$type) { $t = $asOp.MakeGenericMethod($type).Invoke($null, @($op)); $t.Wait(-1) | Out-Null; $t.Result }
  function AwaitAction($op) { $t = $asAct.Invoke($null, @($op)); $t.Wait(-1) | Out-Null }
  $null = [Windows.Networking.Connectivity.NetworkInformation, Windows.Networking.Connectivity, ContentType = WindowsRuntime]
  $null = [Windows.Networking.NetworkOperators.NetworkOperatorTetheringManager, Windows.Networking.NetworkOperators, ContentType = WindowsRuntime]
  $profile = [Windows.Networking.Connectivity.NetworkInformation]::GetInternetConnectionProfile()
  if ($null -eq $profile) {
    $profile = [Windows.Networking.Connectivity.NetworkInformation]::GetConnectionProfiles() | Where-Object { $_.GetNetworkConnectivityLevel() -ne 'None' } | Select-Object -First 1
  }
  if ($null -eq $profile) { $profile = [Windows.Networking.Connectivity.NetworkInformation]::GetConnectionProfiles() | Select-Object -First 1 }
  if ($null -eq $profile) { throw 'no connection to share' }
  $tm = [Windows.Networking.NetworkOperators.NetworkOperatorTetheringManager]::CreateFromConnectionProfile($profile)
  $action = $env:SB_ACTION
  if ($action -eq 'start') {
    $config = $tm.GetCurrentAccessPointConfiguration()
    $config.Ssid = $env:SB_SSID
    $config.Passphrase = $env:SB_PASS
    AwaitAction ($tm.ConfigureAccessPointAsync($config))
    # Windows closes a hotspot nobody is connected to after a few minutes - not on stage.
    try { [Windows.Networking.NetworkOperators.NetworkOperatorTetheringManager]::DisableNoConnectionsTimeout() } catch {}
    if ($tm.TetheringOperationalState -ne 'On') {
      $result = Await ($tm.StartTetheringAsync()) ([Windows.Networking.NetworkOperators.NetworkOperatorTetheringOperationResult])
      if ($result.Status -ne 'Success') { throw "hotspot failed: $($result.Status) $($result.AdditionalErrorMessage)" }
    }
  } elseif ($action -eq 'stop') {
    if ($tm.TetheringOperationalState -ne 'Off') {
      $null = Await ($tm.StopTetheringAsync()) ([Windows.Networking.NetworkOperators.NetworkOperatorTetheringOperationResult])
    }
  }
  $config = $tm.GetCurrentAccessPointConfiguration()
  @{ ok = $true; state = "$($tm.TetheringOperationalState)"; ssid = $config.Ssid; clients = $tm.ClientCount } | ConvertTo-Json -Compress
} catch {
  @{ ok = $false; error = "$($_.Exception.Message)" } | ConvertTo-Json -Compress
}
`

/**
 * Internet and a connected cable, in one PowerShell call. WinRT and .NET answer in about 0.1 s; `Get-NetConnectionProfile` and
 * `Get-NetAdapter` took 9-11 s cold from the app (measured on the Windows 11 VM) - too slow for a page asking every 5 s.
 */
const WINDOWS_STATUS_SCRIPT = String.raw`
$null = [Windows.Networking.Connectivity.NetworkInformation, Windows.Networking.Connectivity, ContentType = WindowsRuntime]
$profile = [Windows.Networking.Connectivity.NetworkInformation]::GetInternetConnectionProfile()
$internet = $null -ne $profile -and "$($profile.GetNetworkConnectivityLevel())" -eq 'InternetAccess'
$cable = @([System.Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces() | Where-Object { $_.OperationalStatus -eq 'Up' -and $_.NetworkInterfaceType -eq 'Ethernet' -and $_.Description -notmatch 'Virtual|Hyper-V|VPN|Loopback|TAP' }).Count -gt 0
@{ internet = $internet; cable = $cable } | ConvertTo-Json -Compress
`

// ---------- running the tools ----------

type Run = (command: string, args: string[], env?: Record<string, string>) => Promise<string>

const run: Run = (command, args, env) =>
  new Promise((resolve, reject) => {
    execFile(command, args, { timeout: 30_000, windowsHide: true, maxBuffer: 4 * 1024 * 1024, env: { ...process.env, ...env } }, (err, stdout, stderr) => {
      if (err) reject(new Error((stderr || err.message).trim().split('\n').at(-1) ?? err.message))
      else resolve(stdout)
    })
  })

function powershell(script: string, env?: Record<string, string>): Promise<string> {
  const encoded = Buffer.from(script, 'utf16le').toString('base64')
  return run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded], env)
}

export interface DesktopNetwork {
  status(): Promise<NetworkStatus>
  scan(): Promise<{ networks: NearbyNetwork[] }>
  join(options: { ssid: string; password: string }): Promise<void>
  startHotspot(): Promise<BandHotspot>
  stopHotspot(): Promise<void>
  /** The address this computer has in its own hotspot, while it is open - the devices nearby listen there too (nearby.ts). */
  hotspotAddress(): string | null
}

export interface NetworkOptions {
  platform: NodeJS.Platform
  /** The hotspot's name and password, made once and kept (settings). */
  hotspot: () => Promise<BandHotspot>
  /** IPv4 addresses per interface (os.networkInterfaces). */
  addresses: () => { name: string; address: string }[]
  online: () => boolean
  run?: Run
}

const HOTSPOT_CONNECTION = 'StageBoard-Hotspot'

export function createDesktopNetwork(options: NetworkOptions): DesktopNetwork {
  const exec = options.run ?? run
  const ps = (script: string, env?: Record<string, string>) => (options.run ? exec('powershell.exe', [script], env) : powershell(script, env))
  let hotspotOn = false
  let linuxHotspotDevice: string | null = null

  const base = { wifiOn: true, permitted: true, locationOn: true, canJoin: true, joinFromList: true, joined: null } as const

  async function windowsHotspotState(): Promise<{ on: boolean; ssid: string | null }> {
    const out = JSON.parse(await ps(WINDOWS_HOTSPOT_SCRIPT, { SB_ACTION: 'status' })) as { ok: boolean; state?: string; ssid?: string; error?: string }
    return { on: out.ok && out.state === 'On', ssid: out.ssid ?? null }
  }

  async function status(): Promise<NetworkStatus> {
    const own = await options.hotspot()
    if (options.platform === 'win32') {
      const [info, interfaces] = await Promise.all([
        ps(WINDOWS_STATUS_SCRIPT).then((o) => JSON.parse(o) as { internet: boolean; cable: boolean }),
        // netsh fails when the Wi-Fi service does not run (no adapter): no Wi-Fi then.
        exec('netsh', ['wlan', 'show', 'interfaces']).catch(() => ''),
      ])
      const wifi = parseNetshInterface(interfaces)
      // Without Wi-Fi (no adapter, or its service off) there is nothing to list, join or open - and no slow hotspot question.
      const hotspot = wifi.present ? await windowsHotspotState().catch(() => ({ on: false, ssid: null })) : { on: false, ssid: null }
      hotspotOn = hotspot.on
      return {
        ...base,
        canScan: wifi.present,
        canJoin: wifi.present,
        joinFromList: wifi.present,
        transport: wifi.ssid ? 'wifi' : info.cable ? 'ethernet' : 'none',
        internet: info.internet,
        ssid: wifi.ssid,
        signal: wifi.signal,
        wifiOn: wifi.present,
        hotspotSupport: wifi.present ? 'fixed' : 'none',
        ...(hotspot.on && hotspot.ssid === own.ssid ? { hotspot: own } : {}),
      }
    }
    if (options.platform === 'linux') {
      const listed = await exec('nmcli', ['-t', '-f', 'DEVICE,TYPE,STATE,CONNECTION', 'device']).catch(() => null)
      if (listed === null) {
        // No NetworkManager (a server, another network tool): what the addresses say, no Wi-Fi list, no hotspot.
        const online = options.addresses().length > 0
        return { ...base, transport: online ? 'other' : 'none', internet: options.online(), ssid: null, signal: null, wifiOn: false, canScan: false, canJoin: false, joinFromList: false, hotspotSupport: 'none' }
      }
      const devices = parseNmcliDevices(listed)
      const connectivity = (await exec('nmcli', ['networking', 'connectivity']).catch(() => '')).trim()
      hotspotOn = devices.wifiConnection === HOTSPOT_CONNECTION
      linuxHotspotDevice = hotspotOn ? devices.wifiDevice : null
      let ssid: string | null = null
      let signal: number | null = null
      if (devices.wifiConnection && !hotspotOn) {
        const { current } = parseNmcliNetworks(await exec('nmcli', ['-t', '-f', 'IN-USE,SSID,SIGNAL,SECURITY', 'dev', 'wifi', 'list', '--rescan', 'no']).catch(() => ''))
        ssid = current?.ssid ?? devices.wifiConnection
        signal = current?.signal ?? null
      }
      return {
        ...base,
        transport: ssid ? 'wifi' : devices.ethernet ? 'ethernet' : 'none',
        internet: connectivity === 'full',
        ssid,
        signal,
        wifiOn: devices.wifiDevice !== null,
        canScan: devices.wifiDevice !== null,
        hotspotSupport: devices.wifiDevice ? 'fixed' : 'none',
        ...(hotspotOn ? { hotspot: own } : {}),
      }
    }
    // A Mac: the Wi-Fi's name where the system tells it (macOS hides it from apps without location access).
    const ports = parseMacHardwarePorts(await exec('networksetup', ['-listallhardwareports']).catch(() => ''))
    const port = ports.wifi
    const summary = port ? await exec('ipconfig', ['getsummary', port]).catch(() => '') : ''
    const ssid = /^\s+SSID : (.+)$/m.exec(summary)?.[1]?.trim() ?? null
    const via = /interface: (\S+)/.exec(await exec('route', ['-n', 'get', 'default']).catch(() => ''))?.[1] ?? null
    const transport = ssid || (via !== null && via === port) ? 'wifi' : via !== null && ports.wired.includes(via) ? 'ethernet' : options.online() ? 'other' : 'none'
    return {
      ...base,
      transport,
      internet: options.online(),
      ssid: ssid === '<redacted>' ? null : ssid,
      signal: null,
      wifiOn: port !== null,
      canScan: port !== null,
      canJoin: port !== null,
      joinFromList: port !== null,
      hotspotSupport: 'none',
    }
  }

  async function macWifiPort(): Promise<string | null> {
    return parseMacHardwarePorts(await exec('networksetup', ['-listallhardwareports']).catch(() => '')).wifi
  }

  async function scan(): Promise<{ networks: NearbyNetwork[] }> {
    if (options.platform === 'win32') {
      // netsh fails when there is no Wi-Fi adapter (its service does not run).
      const out = await exec('netsh', ['wlan', 'show', 'networks', 'mode=bssid']).catch(() => {
        throw new Error('no Wi-Fi')
      })
      return { networks: parseNetshNetworks(out) }
    }
    if (options.platform === 'linux') {
      const out = await exec('nmcli', ['-t', '-f', 'IN-USE,SSID,SIGNAL,SECURITY', 'dev', 'wifi', 'list', '--rescan', 'yes']).catch((err: unknown) => {
        throw new Error(/ENOENT/.test(String(err)) ? 'NetworkManager (nmcli) is not installed' : err instanceof Error ? err.message : String(err))
      })
      return { networks: parseNmcliNetworks(out).networks }
    }
    if ((await macWifiPort()) === null) throw new Error('no Wi-Fi')
    const out = JSON.parse(await exec('system_profiler', ['SPAirPortDataType', '-json'])) as {
      SPAirPortDataType?: { spairport_airport_interfaces?: { spairport_airport_other_local_wireless_networks?: { _name: string; spairport_signal_noise?: string; spairport_security_mode?: string }[] }[] }[]
    }
    const found = out.SPAirPortDataType?.[0]?.spairport_airport_interfaces?.flatMap((i) => i.spairport_airport_other_local_wireless_networks ?? []) ?? []
    const networks = found.map((n) => {
      const dbm = Number(/(-?\d+) dBm/.exec(n.spairport_signal_noise ?? '')?.[1] ?? -100)
      return { ssid: n._name, signal: barsOf(Math.max(0, Math.min(100, 2 * (dbm + 100)))), secure: !/none/i.test(n.spairport_security_mode ?? '') }
    })
    return { networks: networks.sort((a, b) => b.signal - a.signal) }
  }

  async function join({ ssid, password }: { ssid: string; password: string }): Promise<void> {
    if (options.platform === 'win32') {
      const { writeFile, rm, mkdtemp } = await import('node:fs/promises')
      const { join: joinPath } = await import('node:path')
      const { tmpdir } = await import('node:os')
      const dir = await mkdtemp(joinPath(tmpdir(), 'sb-wifi-'))
      const file = joinPath(dir, 'profile.xml')
      try {
        await writeFile(file, windowsWifiProfile(ssid, password))
        await exec('netsh', ['wlan', 'add', 'profile', `filename=${file}`, 'user=current'])
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
      await exec('netsh', ['wlan', 'connect', `name=${ssid}`])
      return
    }
    if (options.platform === 'linux') {
      const connect = () => exec('nmcli', ['dev', 'wifi', 'connect', ssid, ...(password ? ['password', password] : [])])
      // NetworkManager joins only networks in its last scan: one that opened since (a band hotspot) needs a new scan first.
      await connect().catch(async () => {
        await exec('nmcli', ['dev', 'wifi', 'list', '--rescan', 'yes']).catch(() => '')
        await connect()
      })
      return
    }
    const port = await macWifiPort()
    if (!port) throw new Error('no Wi-Fi')
    await exec('networksetup', ['-setairportnetwork', port, ssid, ...(password ? [password] : [])])
  }

  async function startHotspot(): Promise<BandHotspot> {
    const own = await options.hotspot()
    if (options.platform === 'win32') {
      const out = JSON.parse(await ps(WINDOWS_HOTSPOT_SCRIPT, { SB_ACTION: 'start', SB_SSID: own.ssid, SB_PASS: own.password })) as { ok: boolean; error?: string }
      if (!out.ok) throw new Error(out.error?.startsWith('hotspot failed') ? out.error : `hotspot failed: ${out.error ?? ''}`)
      hotspotOn = true
      return own
    }
    if (options.platform === 'linux') {
      const listed = await exec('nmcli', ['-t', '-f', 'DEVICE,TYPE,STATE,CONNECTION', 'device']).catch(() => '')
      const devices = parseNmcliDevices(listed)
      if (!devices.wifiDevice) throw new Error('hotspot failed: no Wi-Fi')
      await exec('nmcli', ['dev', 'wifi', 'hotspot', 'ifname', devices.wifiDevice, 'con-name', HOTSPOT_CONNECTION, 'ssid', own.ssid, 'password', own.password]).catch((err: unknown) => {
        throw new Error(`hotspot failed: ${err instanceof Error ? err.message : String(err)}`)
      })
      hotspotOn = true
      linuxHotspotDevice = devices.wifiDevice
      return own
    }
    throw new Error('hotspot failed: not on this computer')
  }

  async function stopHotspot(): Promise<void> {
    if (options.platform === 'win32') await ps(WINDOWS_HOTSPOT_SCRIPT, { SB_ACTION: 'stop' })
    else if (options.platform === 'linux') await exec('nmcli', ['con', 'down', HOTSPOT_CONNECTION]).catch(() => '')
    hotspotOn = false
    linuxHotspotDevice = null
  }

  function hotspotAddress(): string | null {
    if (!hotspotOn) return null
    const all = options.addresses()
    // Windows' hotspot always serves 192.168.137.0/24 (Internet Connection Sharing); NetworkManager's is on the Wi-Fi device itself.
    if (options.platform === 'win32') return all.find((a) => a.address.startsWith('192.168.137.'))?.address ?? null
    return all.find((a) => a.name === linuxHotspotDevice)?.address ?? null
  }

  return { status, scan, join, startHotspot, stopHotspot, hotspotAddress }
}
