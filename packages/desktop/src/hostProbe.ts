import { connect } from 'node:tls'
import { hostnameOf } from './pins.js'

/** The fingerprint of the certificate a host presents - read without trusting it, for pairing by a typed-in address (#780). */
export function fingerprintOf(host: string, timeoutMs = 5_000): Promise<string> {
  const hostname = hostnameOf(host)
  const portText = host.slice(host.lastIndexOf(':') + 1)
  const port = host.includes(':') && /^\d+$/.test(portText) && !host.endsWith(']') ? Number(portText) : 443
  return new Promise((resolve, reject) => {
    const socket = connect({ host: hostname, port, rejectUnauthorized: false, servername: /^[\d.]+$|:/.test(hostname) ? undefined : hostname, timeout: timeoutMs }, () => {
      const cert = socket.getPeerCertificate()
      socket.end()
      if (!cert?.fingerprint256) reject(new Error('no certificate'))
      else resolve(cert.fingerprint256.replace(/:/g, '').toLowerCase())
    })
    socket.on('error', reject)
    socket.on('timeout', () => socket.destroy(new Error('timeout')))
  })
}
