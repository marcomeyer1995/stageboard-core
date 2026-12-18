import { z } from 'zod'

/**
 * Messages the Host shows to musicians (#679). The host serves devices in different
 * languages, so it sends a code with its values (`messageCode`, `messageParams`) and the device
 * translates it (stage-pwa `i18n/locales/<language>/server.json`). The German text below goes
 * along as `message`: an older app, a log line or `curl` still reads something sensible.
 *
 * Placeholders are i18next's `{{name}}`, so the same template works on the host and in the app.
 * The app's `de/server.json` must say exactly the same - a test there compares the two.
 *
 * Only for what reaches a screen. Programmer errors ("Missing query parameter q") stay plain
 * English text, and the CLI tools (deleteBand, resetAdmin) stay German - they run in a terminal.
 */
export const SERVER_MESSAGES_DE = {
  'backup.unknownTarget': 'Unbekanntes Ziel',
  'backup.folderMissing': 'Ordner nicht da (nicht eingesteckt oder nicht eingehängt): {{path}}',
  'backup.folderNotWritable': 'Der Host darf in diesen Ordner nicht schreiben.',
  'backup.sameDisk': 'Der Ordner liegt auf derselben Platte wie die Daten - Medium nicht eingehängt? Ein zweites Medium wählen.',
  'backup.folderOk': 'Ordner ist beschreibbar und liegt auf einem eigenen Medium.',
  'backup.sshKeyMissing': 'SSH-Schlüssel des Servers fehlt.',
  'backup.nasOk': 'Verbunden - {{path}} ist beschreibbar.',
  'backup.nasNoConnection': 'Keine Verbindung zur NAS.',
  'backup.never': 'Noch keine Sicherung gelaufen',
  'calibration.busy': 'Gerade läuft schon eine Messung - bitte kurz warten.',
  'calibration.unknownRun': 'Unbekannte Messung',
  'band.noneActive': 'Auf diesem Host ist keine Band aktiv.',
  'band.activeAdminOnly': 'Nur ein Admin der aktiven Band.',
  'hardware.gigRunning': 'Ein Auftritt läuft - der Host stellt seine Hardware jetzt nicht auf eine andere Band um. Nach dem Auftritt noch einmal versuchen.',
  'hardware.takeoverOff': 'Der Besitzer dieses Hosts hat nicht erlaubt, dass Bands seine Hardware übernehmen. Am Host: npm run hardware:allow -w node-host -- on',
  'device.notConnected': 'Zielgerät nicht verbunden',
  'speech.pluginMissing': 'Plugin piper-speech ist nicht installiert.',
  'speech.textMissing': 'text fehlt',
  'speech.invalidVoice': 'Ungültige Stimme',
  'speech.invalidSpeed': 'Ungültiges Tempo',
  'speech.downloadBusy': 'Gerade läuft schon ein Download, oder die Stimme ist unbekannt.',
  'speech.notInstalled': 'Piper oder Stimme {{voice}} nicht installiert',
  'plugin.unknownEvent': '{{plugin}}: unbekannter Event-Typ "{{type}}".',
  'plugin.noMidiOut': '{{device}}: kein MIDI-Ausgang an diesem Host eingerichtet.',
  'stems.demucsMissing': 'Demucs ist auf dem Host nicht installiert (docs/03).',
  'job.interrupted': 'Durch einen Neustart des Hosts unterbrochen.',
  'addon.notInstalled': 'Das Add-on „{{addon}}“ ist für diese Band nicht installiert.',
  'addon.toolMissing': 'Auf diesem Host fehlt „{{tool}}“ für das Add-on „{{addon}}“.',
  'job.variantGone': 'Die Song-Variante existiert nicht mehr.',
  'job.trackGone': 'Der Track existiert nicht mehr.',
  'job.audioMissing': 'Die Audiodatei des Tracks liegt nicht auf dem Host.',
  'job.stemPluginMissing': 'Das Add-on „Einzelspuren trennen“ ist nicht installiert.',
  'job.invalidVariantId': 'Ungültige Song-Varianten-ID.',
  'job.invalidIds': 'Ungültige Song- oder Track-ID.',
  'audio.convertFailed': 'Die Audiospur ließ sich auf diesem Gerät nicht nach Opus umwandeln.',
  // Native helpers of add-ons (docs/32 §10) - on the device, through NativeHelperPlugin.
  'helper.missing': 'Das Hilfsprogramm des Add-ons ist auf diesem Gerät nicht installiert.',
  'helper.untrusted': 'Das Hilfsprogramm ist von jemand anderem signiert - StageBoard benutzt es nicht.',
  'helper.incompatible': 'Das Hilfsprogramm passt nicht zu dieser StageBoard-Version.',
  'helper.refused': 'Das Hilfsprogramm hat StageBoard abgelehnt (Signatur).',
  'helper.cancelled': 'Abgebrochen.',
  'helper.gone': 'Das Hilfsprogramm wurde beendet.',
  'helper.failed': 'Das Hilfsprogramm ist fehlgeschlagen.',
  'helper.badRequest': 'Das Hilfsprogramm hat den Auftrag nicht verstanden.',
  'helper.tooOld': 'Das Hilfsprogramm ist zu alt für diese StageBoard-Version.',
  // Installing an add-on's helper from the host's copy of its release (#764) - checked on the device before Android's installer opens.
  'helper.downloadFailed': 'Das Hilfsprogramm konnte nicht vom Host geladen werden.',
  'helper.apkWrongPackage': 'Die Datei ist nicht das Hilfsprogramm dieses Add-ons - nicht installiert.',
  'helper.apkUntrusted': 'Die Datei ist von jemand anderem signiert als das Add-on erlaubt - nicht installiert.',
  'helper.apkTooOld': 'Die Datei ist älter als die Version, die das Add-on braucht - nicht installiert.',
  'stems.notInstalled': 'Trennung in Einzelspuren ist auf dem Host nicht installiert (Demucs, siehe docs/03).',
  'ug.addonMissing': 'Das Add-on „Ultimate Guitar Import“ ist für diese Band nicht installiert.',
  'ug.bandMissing': 'Für Ultimate Guitar fehlt die Band (Add-on-Prüfung).',
} as const

export type HostMessageCode = keyof typeof SERVER_MESSAGES_DE

export const HostMessageParamsSchema = z.record(z.string(), z.union([z.string(), z.number()]))
export type HostMessageParams = z.infer<typeof HostMessageParamsSchema>

/** What a reply or result carries next to `message` - spread into it. */
export type HostMessage = { message: string; messageCode: HostMessageCode; messageParams?: HostMessageParams }

/** The German text for a code, values filled in. */
export function serverMessageText(code: HostMessageCode, params: HostMessageParams = {}): string {
  return SERVER_MESSAGES_DE[code].replace(/\{\{\s*(\w+)\s*\}\}/g, (_, name: string) => String(params[name] ?? ''))
}

/** `{ message, messageCode, messageParams }` for a reply: `send({ status: 'error', ...hostMessage('calibration.busy') })`. */
export function hostMessage(code: HostMessageCode, params?: HostMessageParams): HostMessage {
  return { message: serverMessageText(code, params), messageCode: code, ...(params ? { messageParams: params } : {}) }
}

/** A thrown error that the device can translate; `message` is the German text. */
export class HostMessageError extends Error {
  readonly messageCode: HostMessageCode
  readonly messageParams?: HostMessageParams
  constructor(code: HostMessageCode, params?: HostMessageParams, readonly cause?: unknown) {
    super(serverMessageText(code, params))
    this.name = 'HostMessageError'
    this.messageCode = code
    if (params) this.messageParams = params
  }
}

/** The message fields of any caught error - with code when it carries one. Recognised by shape,
 * not `instanceof`: plugins may come from a separately built bundle. */
export function messageFieldsOf(err: unknown): { message: string; messageCode?: HostMessageCode; messageParams?: HostMessageParams } {
  if (!(err instanceof Error)) return { message: String(err) }
  const { messageCode, messageParams } = err as Error & { messageCode?: unknown; messageParams?: unknown }
  if (typeof messageCode === 'string' && messageCode in SERVER_MESSAGES_DE) {
    return { message: err.message, messageCode: messageCode as HostMessageCode, ...(messageParams && typeof messageParams === 'object' ? { messageParams: messageParams as HostMessageParams } : {}) }
  }
  return { message: err.message }
}
