/** The desktop host listens here unless PORT says otherwise - 443 needs root on Linux, 8443 is the tablet host's port too. */
export const DEFAULT_PORT = 8443

/** What node-host gets from the desktop app (#780): its data in the app's data folder, the app's own certificate, a port it may open. */
export function hostEnvironment(base: NodeJS.ProcessEnv, paths: { stateDir: string; certFile: string; keyFile: string }): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [key, value] of Object.entries(base)) if (value !== undefined) env[key] = value
  return {
    ...env,
    PORT: base.PORT ?? String(DEFAULT_PORT),
    STAGEBOARD_STATE_DIR: base.STAGEBOARD_STATE_DIR ?? paths.stateDir,
    STAGEBOARD_TLS_CERT: paths.certFile,
    STAGEBOARD_TLS_KEY: paths.keyFile,
    // A host with a screen: no host code - it is never handed to another band that way (#1082).
    STAGEBOARD_WINDOWED: '1',
  }
}
