import { describe, expect, it } from 'vitest'
import { barsOf, createDesktopNetwork, newHotspot, nmcliFields, parseMacHardwarePorts, parseNetshInterface, parseNetshNetworks, parseNmcliDevices, parseNmcliNetworks, windowsWifiProfile } from './network.js'

describe('signal and the hotspot name', () => {
  it('maps percent to 0-4 bars', () => {
    expect([0, 12, 13, 50, 88, 100].map(barsOf)).toEqual([0, 0, 1, 2, 4, 4])
  })
  it('makes a recognisable name and a lowercase password without look-alikes', () => {
    const h = newHotspot(() => 0)
    expect(h).toEqual({ ssid: 'StageBoard-AAAA', password: 'aaaaaaaaaaaa' })
    expect(newHotspot().password).toMatch(/^[a-z2-9]{12}$/)
  })
})

describe('NetworkManager', () => {
  it('splits nmcli fields with escaped colons', () => {
    expect(nmcliFields('*:Cafe\\: Gast:80:WPA2')).toEqual(['*', 'Cafe: Gast', '80', 'WPA2'])
  })
  it('lists networks once each, strongest first, and finds the current one', () => {
    const out = ' :Nachbar:40:WPA2\n*:Proberaum:90:WPA2 WPA3\n :Proberaum:30:WPA2\n :Offen:65:\n :Offen2:20:--\n :::\n'
    const { networks, current } = parseNmcliNetworks(out)
    expect(networks).toEqual([
      { ssid: 'Proberaum', signal: 4, secure: true },
      { ssid: 'Offen', signal: 3, secure: false },
      { ssid: 'Nachbar', signal: 2, secure: true },
      { ssid: 'Offen2', signal: 1, secure: false },
    ])
    expect(current).toEqual({ ssid: 'Proberaum', signal: 4 })
  })
  it('finds the Wi-Fi device, its connection and a cable', () => {
    expect(parseNmcliDevices('enp3s0:ethernet:connected:Kabel\nwlp2s0:wifi:connected:StageBoard-Hotspot\nlo:loopback:connected (externally):lo\n')).toEqual({
      wifiDevice: 'wlp2s0',
      wifiConnection: 'StageBoard-Hotspot',
      ethernet: true,
    })
    expect(parseNmcliDevices('ens18:ethernet:connected:x\n')).toEqual({ wifiDevice: null, wifiConnection: null, ethernet: true })
  })
})

describe('netsh (German and English Windows)', () => {
  it('reads the connected Wi-Fi', () => {
    const de = 'Es ist 1 Schnittstelle auf dem System vorhanden:\n\n    Name                   : WLAN\n    Status                 : Verbunden\n    SSID                   : Proberaum\n    BSSID                  : aa:bb:cc:dd:ee:ff\n    Signal                 : 81%\n'
    expect(parseNetshInterface(de)).toEqual({ ssid: 'Proberaum', signal: 3, present: true })
    expect(parseNetshInterface('Es ist 1 Schnittstelle auf dem System vorhanden:\n    Name : WLAN\n    GUID : x\n    Status : Getrennt\n')).toEqual({ ssid: null, signal: null, present: true })
    expect(parseNetshInterface('Der Drahtlos-AutoConfig-Dienst (wlansvc) wird nicht ausgeführt.')).toEqual({ ssid: null, signal: null, present: false })
  })
  it('lists networks with their security and best signal', () => {
    const de = [
      'SSID 1 : Proberaum',
      '    Netzwerktyp             : Infrastruktur',
      '    Authentifizierung       : WPA2-Personal',
      '    Verschlüsselung         : CCMP',
      '    BSSID 1                 : aa:bb',
      '         Signal             : 40%',
      '    BSSID 2                 : aa:cc',
      '         Signal             : 92%',
      '',
      'SSID 2 : Gast',
      '    Network type            : Infrastructure',
      '    Authentication          : Open',
      '    BSSID 1                 : bb:cc',
      '         Signal             : 30%',
      'SSID 3 : ',
      '    Netzwerktyp             : Infrastruktur',
    ].join('\r\n')
    expect(parseNetshNetworks(de)).toEqual([
      { ssid: 'Proberaum', signal: 4, secure: true },
      { ssid: 'Gast', signal: 1, secure: false },
    ])
  })
  it('writes a WPA2 profile (or an open one) with the name escaped', () => {
    const profile = windowsWifiProfile('A&B <x>', 'p"w')
    expect(profile).toContain(`<hex>${Buffer.from('A&B <x>').toString('hex').toUpperCase()}</hex>`)
    expect(profile).toContain('<name>A&amp;B &lt;x&gt;</name>')
    expect(profile).toContain('<keyMaterial>p&quot;w</keyMaterial>')
    expect(windowsWifiProfile('Gast', '')).toContain('<authentication>open</authentication>')
  })
})

describe('the desktop network on Linux', () => {
  const hotspot = { ssid: 'StageBoard-ABCD', password: 'secretsecret' }
  function fake(responses: Record<string, string>) {
    const calls: string[] = []
    const network = createDesktopNetwork({
      platform: 'linux',
      hotspot: async () => hotspot,
      addresses: () => [
        { name: 'enp3s0', address: '192.168.1.5' },
        { name: 'wlp2s0', address: '10.42.0.1' },
      ],
      online: () => true,
      run: async (command, args) => {
        const key = `${command} ${args.join(' ')}`
        calls.push(key)
        const hit = Object.entries(responses).find(([k]) => key.startsWith(k))
        if (!hit) throw new Error(`unexpected ${key}`)
        return hit[1]
      },
    })
    return { network, calls }
  }

  it('reports the Wi-Fi it is on, with internet', async () => {
    const { network } = fake({
      'nmcli -t -f DEVICE': 'wlp2s0:wifi:connected:Proberaum\n',
      'nmcli networking connectivity': 'full\n',
      'nmcli -t -f IN-USE': '*:Proberaum:70:WPA2\n',
    })
    expect(await network.status()).toMatchObject({ transport: 'wifi', ssid: 'Proberaum', signal: 3, internet: true, hotspotSupport: 'fixed' })
    expect((await network.status()).hotspot).toBeUndefined()
  })

  it('opens the hotspot on the Wi-Fi device under its own name, and listens on its address', async () => {
    const { network, calls } = fake({
      'nmcli -t -f DEVICE': 'wlp2s0:wifi:disconnected:\n',
      'nmcli dev wifi hotspot': '',
      'nmcli con down': '',
    })
    expect(await network.startHotspot()).toEqual(hotspot)
    expect(calls).toContain('nmcli dev wifi hotspot ifname wlp2s0 con-name StageBoard-Hotspot ssid StageBoard-ABCD password secretsecret')
    expect(network.hotspotAddress()).toBe('10.42.0.1')
    await network.stopHotspot()
    expect(network.hotspotAddress()).toBeNull()
  })

  it('scans again when the network is not in the last scan, then joins', async () => {
    let tries = 0
    const calls: string[] = []
    const network = createDesktopNetwork({
      platform: 'linux',
      hotspot: async () => hotspot,
      addresses: () => [],
      online: () => true,
      run: async (command, args) => {
        calls.push(`${command} ${args.join(' ')}`)
        if (args[2] === 'connect' && tries++ === 0) throw new Error('Es wurde kein Netzwerk mit SSID »AndroidShare_1« gefunden.')
        return ''
      },
    })
    await network.join({ ssid: 'AndroidShare_1', password: 'pw123456' })
    expect(calls).toEqual(['nmcli dev wifi connect AndroidShare_1 password pw123456', 'nmcli dev wifi list --rescan yes', 'nmcli dev wifi connect AndroidShare_1 password pw123456'])
  })

  it('without NetworkManager says what the addresses say, and offers no hotspot', async () => {
    const { network } = fake({})
    expect(await network.status()).toMatchObject({ transport: 'other', wifiOn: false, joinFromList: false, hotspotSupport: 'none' })
  })

  it('says why without a Wi-Fi device', async () => {
    const { network } = fake({ 'nmcli -t -f DEVICE': 'ens18:ethernet:connected:x\n' })
    await expect(network.startHotspot()).rejects.toThrow(/^hotspot failed/)
  })
})

describe('parseMacHardwarePorts', () => {
  it('finds the Wi-Fi device and the wired ones', () => {
    const out = 'Hardware Port: Ethernet\nDevice: en0\nEthernet Address: bc:24\n\nHardware Port: Wi-Fi\nDevice: en1\n\nHardware Port: Thunderbolt Bridge\nDevice: bridge0\n\nHardware Port: USB 10/100/1000 LAN\nDevice: en7\n'
    expect(parseMacHardwarePorts(out)).toEqual({ wifi: 'en1', wired: ['en0', 'en7'] })
  })

  it('has no Wi-Fi on a Mac without one', () => {
    expect(parseMacHardwarePorts('Hardware Port: Ethernet\nDevice: en0\n')).toEqual({ wifi: null, wired: ['en0'] })
  })
})
