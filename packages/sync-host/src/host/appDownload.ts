import type { HostRoute } from './routes.js'

/** An app build a host hands out: what scripts/build-android-app.sh writes next to the APK, or what a tablet host reads from its
 * own installed app (#1052). */
export interface AppVersion {
  versionCode: number
  versionName: string
  builtAt: string
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
}

/** The download page a new band member opens on their phone (stage-size: big text, big button). */
export function downloadPage(version: AppVersion | null): string {
  const body = version
    ? `<p>Version ${escapeHtml(version.versionName)}</p>
<a class="button" href="/app/stageboard.apk" download="stageboard.apk">App herunterladen</a>
<ol>
<li>„App herunterladen“ tippen und die Datei öffnen.</li>
<li>Android fragt einmal, ob Apps aus dieser Quelle installiert werden dürfen – erlauben.</li>
<li>Installieren, StageBoard öffnen und den QR-Code der Band scannen.</li>
</ol>`
    : '<p>Auf diesem Host ist noch keine App gebaut.</p>'
  return `<!doctype html>
<html lang="de">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>StageBoard-App</title>
<style>
body { margin: 0; padding: 24px 16px; background: #000; color: #e5e5e5; font: 18px/1.5 system-ui, sans-serif; }
main { max-width: 32rem; margin: 0 auto; }
h1 { font-size: 28px; }
.button { display: flex; align-items: center; justify-content: center; min-height: 64px; margin: 24px 0; border-radius: 12px; background: #f59e0b; color: #000; font-weight: 800; font-size: 20px; text-decoration: none; }
li { margin: 8px 0; }
</style>
</head>
<body><main>
<h1>StageBoard für Android</h1>
${body}
</main></body>
</html>
`
}

/**
 * The two app routes every host answers the same (#348, #1052): `/app` (download page) and `/app/version.json` (the installed app compares
 * its own build number against it and offers the update). The APK itself is the platform's: a file next to the laptop host, the installed
 * package on a tablet host (streamed natively). `version` is null while this host has no app to hand out.
 */
export function appPageRoutes(version: () => AppVersion | null | Promise<AppVersion | null>): HostRoute[] {
  return [
    { method: 'GET', pattern: '/app', handle: async () => ({ status: 200, binary: { data: new TextEncoder().encode(downloadPage(await version())), contentType: 'text/html; charset=utf-8' } }) },
    {
      method: 'GET',
      pattern: '/app/version.json',
      handle: async () => {
        const current = await version()
        return current ? { status: 200, body: current } : { status: 404, body: { status: 'error', message: 'No app build on this Host' } }
      },
    },
  ]
}
