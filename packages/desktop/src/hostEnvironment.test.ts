import { describe, expect, it } from 'vitest'
import { DEFAULT_PORT, hostEnvironment } from './hostEnvironment.js'

const paths = { stateDir: '/data/host', certFile: '/data/tls/c.pem', keyFile: '/data/tls/k.pem' }

describe('what the desktop app hands its host (#780)', () => {
  it('puts the data in the app folder and uses its own certificate on 8443', () => {
    const env = hostEnvironment({ HOME: '/home/x' }, paths)
    expect(env).toMatchObject({ HOME: '/home/x', PORT: String(DEFAULT_PORT), STAGEBOARD_STATE_DIR: '/data/host', STAGEBOARD_TLS_CERT: '/data/tls/c.pem', STAGEBOARD_TLS_KEY: '/data/tls/k.pem' })
  })

  it('tells the host it has a screen, so it makes no host code (#1082)', () => {
    expect(hostEnvironment({}, paths)).toMatchObject({ STAGEBOARD_WINDOWED: '1' })
  })

  it('keeps a port and data folder set from outside', () => {
    expect(hostEnvironment({ PORT: '9443', STAGEBOARD_STATE_DIR: '/elsewhere' }, paths)).toMatchObject({ PORT: '9443', STAGEBOARD_STATE_DIR: '/elsewhere' })
  })
})
