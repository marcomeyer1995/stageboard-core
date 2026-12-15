import { describe, expect, it } from 'vitest'
import { DEFAULT_PORT, headlessPaths, hostEnvironment } from './hostEnvironment.js'

const paths = { stateDir: '/data/host', certFile: '/data/tls/c.pem', keyFile: '/data/tls/k.pem' }

describe('what the desktop app hands its host (#780)', () => {
  it('puts the data in the app folder and uses its own certificate on 8443', () => {
    const env = hostEnvironment({ HOME: '/home/x' }, paths)
    expect(env).toMatchObject({ HOME: '/home/x', PORT: String(DEFAULT_PORT), STAGEBOARD_STATE_DIR: '/data/host', STAGEBOARD_TLS_CERT: '/data/tls/c.pem', STAGEBOARD_TLS_KEY: '/data/tls/k.pem' })
  })

  it('tells the host it has a screen, so it makes no host code (#1082)', () => {
    expect(hostEnvironment({}, paths)).toMatchObject({ STAGEBOARD_WINDOWED: '1' })
  })

  it('runs under the app\'s device id and leaves the device announcement to the app (docs/39)', () => {
    expect(hostEnvironment({}, paths, true, 'dev-1')).toMatchObject({ STAGEBOARD_HOST_ID: 'dev-1', STAGEBOARD_DEVICE_ANNOUNCE: 'off' })
    expect(hostEnvironment({}, paths, false)).not.toHaveProperty('STAGEBOARD_DEVICE_ANNOUNCE')
    expect(hostEnvironment({}, paths)).not.toHaveProperty('STAGEBOARD_HOST_ID')
  })

  it('keeps a port and data folder set from outside', () => {
    expect(hostEnvironment({ PORT: '9443', STAGEBOARD_STATE_DIR: '/elsewhere' }, paths)).toMatchObject({ PORT: '9443', STAGEBOARD_STATE_DIR: '/elsewhere' })
  })

  it('the Headless Host is not windowed: no STAGEBOARD_WINDOWED, even one inherited (#1084)', () => {
    expect(hostEnvironment({ STAGEBOARD_WINDOWED: '1' }, paths, false)).not.toHaveProperty('STAGEBOARD_WINDOWED')
  })
})

describe('where the Headless Host keeps its data (#1084)', () => {
  it('in STAGEBOARD_STATE_DIR (the systemd unit), the certificate beside it', () => {
    expect(headlessPaths({ STAGEBOARD_STATE_DIR: '/var/lib/stageboard/host' }, '/home/x')).toEqual({ stateDir: '/var/lib/stageboard/host', tlsDir: '/var/lib/stageboard/tls' })
  })

  it('else in the user\'s data folder', () => {
    expect(headlessPaths({}, '/home/x')).toEqual({ stateDir: '/home/x/.local/share/stageboard/host', tlsDir: '/home/x/.local/share/stageboard/tls' })
    expect(headlessPaths({ XDG_DATA_HOME: '/data' }, '/home/x').stateDir).toBe('/data/stageboard/host')
  })
})
