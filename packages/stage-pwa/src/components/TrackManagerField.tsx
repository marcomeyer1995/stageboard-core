import i18n from '../i18n'
import { useEffect, useMemo, useRef, useState } from 'react'
import { StemRoleSchema, type AsyncJob, type StemRole, type TrackKind, type TrackMeta } from 'shared-types'
import { measureAudioDurationMs } from '../lib/measureAudioDuration'
import { randomId } from '../lib/id'
import { removeAsyncJob } from '../lib/asyncJobsDb'
import { getTrack, putTrack, removeTrack, updateStem } from '../lib/songVariantsDb'
import { guessStemRole, labelFromFileName, playableTracks, STEM_ROLE_LABELS, stemLengthsDiffer, stemsOf, uploadedStems } from '../lib/stems'
import { useAsyncJobsStore } from '../store/useAsyncJobsStore'
import { NoEncoderError, toTrackFile, TRACK_MIME } from '../lib/engine/trackFile'
import { useDialogStore } from '../store/useDialogStore'
import { usePluginsStore } from '../store/usePluginsStore'
import { AddonTrackActionDialog } from './AddonTrackActionDialog'
import { addonsForSlot } from '../lib/addonUi/builtinAddons'
import { useAddonRegistry } from '../lib/addonUi/addonRegistry'
import { isIcon, type IconName } from './Icon'
import { TrackSourceSlots } from './TrackSourceSlots'
import { AddonSourceDialog } from './AddonSourceDialog'
import type { Addon } from '../lib/addonUi/builtinAddons'
import { INPUT } from './ui/styles'
import { AddRow, Button, Dialog, IconButton } from './ui'
import { useTranslation } from 'react-i18next'
import { hostErrorText } from '../lib/hostMessage'

const JOB_LABELS: Record<AsyncJob['type'], string> = {
  get 'audio-import'() {
    return i18n.t('editor:tm.job.audioImport')
  },
  get 'stem-separation'() {
    return i18n.t('editor:tm.job.stems')
  },
  get 'opus-convert'() {
    return i18n.t('editor:tm.job.opus')
  },
}

interface TrackManagerFieldProps {
  variantId: string
  tracks: TrackMeta[]
  /** True when the variant hasn't been saved yet - there's no document to attach anything to. */
  disabled: boolean
  /** "Titel Band" - what the YouTube search starts with (#618). */
  searchQuery?: string
}

const KIND_LABELS: Record<TrackKind, string> = {
  get reference() {
    return i18n.t('editor:tm.kind.reference')
  },
  get 'band-mix'() {
    return i18n.t('editor:tm.kind.bandMix')
  },
  get stem() {
    return i18n.t('editor:tm.kind.stem')
  },
}

/** A finished job has nothing more to say - its result is the track in the list - so its line goes by itself after this long (a failed one stays until dismissed). */
export const DONE_JOB_VISIBLE_MS = 5_000

const NO_ROLE = 'none'

/** Attach/remove any number of named tracks (reference/band-mix/stem) on a song variant - and,
 * with the stem-separation plugin installed (#9), split one into stems on the Host.
 * Stems form sets (docs/22 §2): those split from a track are listed under it, uploaded ones
 * (several files at once, e.g. from the band leader) in a set of their own. */
export function TrackManagerField({ variantId, tracks, disabled, searchQuery = '' }: TrackManagerFieldProps) {
  const { t } = useTranslation('editor')
  const [busyTrackId, setBusyTrackId] = useState<string | null>(null)
  const [uploadKind, setUploadKind] = useState<TrackKind>('band-mix')
  const fileInput = useRef<HTMLInputElement>(null)
  // Only this variant's jobs, oldest first - so a stray leftover from another song's editing
  // session never shows here, and multiple queued extractions (rare, but possible) list in the
  // order they were started.
  const variantJobs = useAsyncJobsStore((state) => state.jobs)
    .filter((job) => job.variantId === variantId)
    .sort((a, b) => a.createdAt - b.createdAt)
  // Done jobs clear themselves: every download would otherwise leave a "done" line behind that has to be hidden by hand.
  const doneJobIds = variantJobs.filter((job) => job.status === 'done').map((job) => job.id).join(',')
  useEffect(() => {
    if (doneJobIds === '') return
    const timers = doneJobIds.split(',').map((id) => setTimeout(() => void removeAsyncJob(id).catch(() => {}), DONE_JOB_VISIBLE_MS))
    return () => timers.forEach(clearTimeout)
  }, [doneJobIds])
  const installed = usePluginsStore((state) => state.installed)
  // What an installed add-on offers on one track (docs/36 §6, slot `song-editor.track-action`): today the stem add-on's "Spuren trennen".
  const addons = useAddonRegistry((state) => state.addons)
  const trackActions = useMemo(() => addonsForSlot('song-editor.track-action', installed.filter((p) => p.enabled).map((p) => p.id), addons), [installed, addons])
  const promptFields = useDialogStore((state) => state.promptFields)
  const confirm = useDialogStore((state) => state.confirm)
  // "+ Track hinzufügen" (#604): kind, then a file or a YouTube link - in a dialog, not squeezed
  // into the section.
  const [adding, setAdding] = useState(false)
  // An add-on's dialog replaces the 'Track hinzufügen' dialog - never on top of it. Going back reopens this one.
  const [sourceAddon, setSourceAddon] = useState<{ addon: Addon; query: string } | null>(null)
  const query = searchQuery
  const [trackAction, setTrackAction] = useState<{ addon: Addon; track: TrackMeta } | null>(null)
  const [uploadProgress, setUploadProgress] = useState<string | null>(null)
  // The stem being listened to, as a local object URL (fetched from the Host on demand).
  const [listening, setListening] = useState<{ trackId: string; url: string } | null>(null)
  useEffect(
    () => () => {
      if (listening) URL.revokeObjectURL(listening.url)
    },
    [listening],
  )

  async function listen(track: TrackMeta) {
    if (listening?.trackId === track.id) {
      setListening(null)
      return
    }
    setBusyTrackId(track.id)
    const blob = await getTrack(variantId, track.id)
    setBusyTrackId(null)
    if (blob) setListening({ trackId: track.id, url: URL.createObjectURL(blob) })
  }

  /** Name and role of a stem - the role may stay empty (band-leader stems have no fixed structure). */
  async function editStem(track: TrackMeta) {
    const result = await promptFields(
      t('tm.editStem'),
      [
        { key: 'label', label: t('tm.name'), defaultValue: track.label },
        {
          key: 'role',
          label: t('tm.role'),
          type: 'radio',
          defaultValue: track.role ?? NO_ROLE,
          options: [{ value: NO_ROLE, label: t('tm.noRole') }, ...StemRoleSchema.options.map((role) => ({ value: role, label: STEM_ROLE_LABELS[role] }))],
        },
      ],
      t('tm.apply'),
    )
    if (!result?.label?.trim()) return
    const role = StemRoleSchema.safeParse(result.role)
    await updateStem(variantId, track.id, result.label, role.success ? role.data : undefined)
  }

  /** ▶ / ✎ / 🗑 as icons (Marco, 2026-10-20: clear enough) - one row per track on the phone (#604). */
  function playButton(track: TrackMeta) {
    const playing = listening?.trackId === track.id
    return (
      <IconButton
        icon={playing ? 'pause' : 'play'}
        label={playing ? t('tm.pause', { name: track.label }) : t('tm.listen', { name: track.label })}
        variant={playing ? 'primary' : 'secondary'}
        aria-pressed={playing}
        onClick={() => void listen(track)}
        disabled={busyTrackId === track.id}
      />
    )
  }

  function removeButton(track: TrackMeta) {
    return (
      <IconButton
        icon="delete"
        label={t('tm.remove', { name: track.label })}
        // Red like every destructive action - over the button's own ink colour.
        className="!text-danger"
        onClick={() => void handleRemove(track)}
        disabled={disabled || busyTrackId === track.id}
      />
    )
  }

  function stemSet(stems: TrackMeta[]) {
    return (
      <>
        {stemLengthsDiffer(stems) && <span className="ml-4 text-sm text-warn">{t('tm.lengthsDiffer')}</span>}
        {stems.map((stem) => (
          <div key={stem.id} className="ml-4 flex flex-col gap-1 border-l-2 border-line pl-2">
            <div className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate text-sm text-ink">
                {stem.label}
                {/* The role only where the name doesn't already say it ("Schlagzeug Schlagzeug"). */}
                {stem.role && STEM_ROLE_LABELS[stem.role] !== stem.label && <span className="ml-2 text-xs text-ink-faint">{STEM_ROLE_LABELS[stem.role]}</span>}
              </span>
              {playButton(stem)}
              <IconButton icon="edit" label={t('tm.edit', { name: stem.label })} onClick={() => void editStem(stem)} disabled={disabled} />
              {removeButton(stem)}
            </div>
            {listening?.trackId === stem.id && <audio controls autoPlay src={listening.url} className="w-full" />}
          </div>
        ))}
      </>
    )
  }

  /** One file, or - for stems - several at once, each named after its file with a guessed role. */
  async function handleFiles(e: React.ChangeEvent<HTMLInputElement>) {
    const files = [...(e.target.files ?? [])]
    e.target.value = ''
    const stem = uploadKind === 'stem'
    for (const [i, file] of (stem ? files : files.slice(0, 1)).entries()) {
      const id = randomId()
      setBusyTrackId(id)
      if (stem && files.length > 1) setUploadProgress(t('tm.uploading', { n: i + 1, total: files.length }))
      const durationMs = await measureAudioDurationMs(file)
      const role: StemRole | undefined = stem ? guessStemRole(file.name) : undefined
      try {
        // Every file goes up as Ogg Opus, converted here (#775) - the host never has to.
        const track = await toTrackFile(file, (done) => setUploadProgress(t('tm.converting', { name: file.name, pct: Math.round(done * 100) })))
        await putTrack(
          variantId,
          {
            id,
            kind: uploadKind,
            label: stem ? labelFromFileName(file.name) : KIND_LABELS[uploadKind],
            source: 'upload',
            parentTrackId: null,
            ...(role && { role }),
            mimeType: TRACK_MIME,
            addedAt: Date.now(),
            ...(durationMs !== null && { durationMs }),
          },
          track,
        )
      } catch (err) {
        setUploadProgress(err instanceof NoEncoderError ? t('tm.noEncoder') : `${file.name}: ${err instanceof Error ? err.message : String(err)}`)
        setBusyTrackId(null)
        return
      }
    }
    setUploadProgress(null)
    setBusyTrackId(null)
    setAdding(false)
  }

  /** An icon is quickly tapped by mistake - removing asks first (#604). */
  async function handleRemove(track: TrackMeta) {
    if (!(await confirm(t('tm.removeAsk', { name: track.label }), { confirmLabel: t('remove'), danger: true }))) return
    setBusyTrackId(track.id)
    await removeTrack(variantId, track.id)
    setBusyTrackId(null)
  }

  return (
    <div className="flex flex-col gap-1 text-sm text-ink-muted">
      {t('tm.tracks')}
      {/* Capped height, not open-ended - a long list must not push what follows it down, applied
          consistently even though this list is usually short (Marco: every dynamically-sized
          list should get this, not just the ones that obviously need it today). */}
      <div className="flex max-h-64 flex-col gap-1 overflow-y-auto">
        {tracks.length === 0 && <span className="text-xs text-ink-faint">{t('tm.none')}</span>}
        {playableTracks(tracks).map((track) => (
          <div key={track.id} className="flex flex-col gap-1">
            <div className="flex items-center gap-2">
              {/* Name and kind on their own lines - on a phone one line cut both (#851). */}
              <span className="flex min-w-0 flex-1 flex-col text-sm text-ink">
                <span className="break-words">{track.label}</span>
                <span className="text-xs text-ink-faint">{KIND_LABELS[track.kind]}</span>
              </span>
              {playButton(track)}
              {trackActions.map(({ addon, entry }) => (
                <IconButton key={`${addon.id}:${entry.id}`} icon={(entry.icon && isIcon(entry.icon) ? entry.icon : 'more') as IconName} label={entry.title} onClick={() => setTrackAction({ addon, track })} disabled={disabled} />
              ))}
              {removeButton(track)}
            </div>
            {listening?.trackId === track.id && <audio controls autoPlay src={listening.url} className="w-full" />}
            {stemSet(stemsOf(tracks, track.id))}
          </div>
        ))}
        {uploadedStems(tracks).length > 0 && (
          <div className="flex flex-col gap-1">
            <span className="text-xs text-ink-faint">{t('tm.uploaded')}</span>
            {stemSet(uploadedStems(tracks))}
          </div>
        )}
      </div>
      {variantJobs.length > 0 && (
        <div className="flex flex-col gap-1">
          {variantJobs.map((job) => (
            <div key={job.id} className="flex items-center gap-2 text-xs">
              {job.status === 'error' ? (
                <span className="text-danger">
                  {t('tm.failed', { job: JOB_LABELS[job.type], error: hostErrorText(job) })}
                </span>
              ) : job.status === 'done' ? (
                <span className="text-ink-faint">{t('tm.done', { job: JOB_LABELS[job.type] })}</span>
              ) : (
                <span className="text-ink-faint">
                  {JOB_LABELS[job.type]} {job.status === 'running' ? `${Math.round(job.progress * 100)} %` : t('tm.waiting')}
                </span>
              )}
              {(job.status === 'error' || job.status === 'done') && (
                <Button onClick={() => void removeAsyncJob(job.id)}>
                  {t('tm.hide')}
                </Button>
              )}
            </div>
          ))}
        </div>
      )}
      <AddRow label={t('tm.add')} onClick={() => setAdding(true)} disabled={disabled || busyTrackId !== null} />
      {uploadProgress && <span className="text-xs text-ink-faint">{uploadProgress}</span>}
      {disabled && <span className="text-xs text-ink-faint">{t('tm.saveFirst')}</span>}
      {adding && (
        <Dialog title={t('tm.add')} closeLabel={t('cancel')} onClose={() => setAdding(false)}>
          <div className="flex flex-col gap-3 text-base text-ink">
            <label className="flex flex-col gap-1 text-sm text-ink-muted">
              {t('tm.kindLabel')}
              <select className={`min-h-form px-3 text-base ${INPUT}`} value={uploadKind} onChange={(e) => setUploadKind(e.target.value as TrackKind)}>
                {(Object.keys(KIND_LABELS) as TrackKind[]).map((kind) => (
                  <option key={kind} value={kind}>
                    {KIND_LABELS[kind]}
                  </option>
                ))}
              </select>
            </label>
            {/* The file picker is a Button like every other way to add a track - same component, so the same height in every tier; the input itself can't be styled. */}
            <Button fullWidth disabled={busyTrackId !== null} onClick={() => fileInput.current?.click()}>
              {uploadKind === 'stem' ? t('tm.chooseFiles') : t('tm.chooseFile')}
            </Button>
            <input ref={fileInput} type="file" accept="audio/*" multiple={uploadKind === 'stem'} className="hidden" disabled={busyTrackId !== null} onChange={handleFiles} />
            {uploadKind === 'stem' && (
              <span className="text-sm text-ink-faint">{t('tm.multi')}</span>
            )}
            {/* An add-on's own way to get a track (docs/36 §6, #964): the editor draws its description and knows nothing of the service. */}
            <TrackSourceSlots query={query} onOpen={(addon, q) => (setSourceAddon({ addon, query: q }), setAdding(false))} />
          </div>
        </Dialog>
      )}
      {sourceAddon && (
        <AddonSourceDialog
          addon={sourceAddon.addon}
          variantId={variantId}
          query={sourceAddon.query}
          onLeave={() => (setSourceAddon(null), setAdding(true))}
        />
      )}
      {trackAction && (
        <AddonTrackActionDialog
          addon={trackAction.addon}
          variantId={variantId}
          track={{ id: trackAction.track.id, label: trackAction.track.label, hasStems: stemsOf(tracks, trackAction.track.id).length > 0 }}
          onClose={() => setTrackAction(null)}
        />
      )}
    </div>
  )
}
