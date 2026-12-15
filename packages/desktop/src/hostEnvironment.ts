import { homedir } from 'node:os'
import { join } from 'node:path'

/** The desktop host listens here unless PORT says otherwise - 443 needs root on Linux, 8443 is the tablet host's port too. */
export const DEFAULT_PORT = 8443

/**
 * What node-host gets from the desktop package (#780): its data folder, the package's own certificate, a port it may open. `windowed`:
 * started by the app with its window - a host with a screen, which makes no host code (#1082). The Headless Host (#1084) is not.
 * `hostId`: the app's device id, the id the host runs under.
 */
export function hostEnvironment(
  base: NodeJS.ProcessEnv,
  paths: { stateDir: string; certFile: string; keyFile: string },
  windowed = true,
  hostId: string | null = null,
): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [key, value] of Object.entries(base)) if (value !== undefined) env[key] = value
  delete env.STAGEBOARD_WINDOWED
  return {
    ...env,
    PORT: base.PORT ?? String(DEFAULT_PORT),
    STAGEBOARD_STATE_DIR: base.STAGEBOARD_STATE_DIR ?? paths.stateDir,
    STAGEBOARD_TLS_CERT: paths.certFile,
    STAGEBOARD_TLS_KEY: paths.keyFile,
    // A host with a screen: no host code - it is never handed to another band that way (#1082).
    // The app announces the computer as a device itself, host or not (docs/39) - its host does not announce it a second time.
    ...(windowed ? { STAGEBOARD_WINDOWED: '1', STAGEBOARD_DEVICE_ANNOUNCE: 'off' } : {}),
    // The host is the app's device: the band's host list names it by the device id (#1132).
    ...(hostId ? { STAGEBOARD_HOST_ID: hostId } : {}),
  }
}

/**
 * Where the Headless Host keeps its data (#1084): STAGEBOARD_STATE_DIR when set (the systemd unit sets /var/lib/stageboard/host), else the
 * user's data folder. The certificate sits beside it, in `tls`, like the app's `host` and `tls` folders.
 */
export function headlessPaths(base: NodeJS.ProcessEnv, home = homedir()): { stateDir: string; tlsDir: string } {
  const stateDir = base.STAGEBOARD_STATE_DIR || join(base.XDG_DATA_HOME || join(home, '.local', 'share'), 'stageboard', 'host')
  return { stateDir, tlsDir: join(stateDir, '..', 'tls') }
}
