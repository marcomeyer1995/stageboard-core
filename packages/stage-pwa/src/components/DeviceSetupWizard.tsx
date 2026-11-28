import i18n from '../i18n'
import { useSettledVisualViewport, visibleArea } from '../lib/useVisualViewport'
import { useEffect, useState } from 'react'
import type { HardwareId, LogicalDevice, PluginInstallation } from 'shared-types'
import { CAPABILITIES, hostTargetOf, isHostTarget, migrateExecutionTarget } from 'shared-types'
import { useTargetWorld } from '../lib/targetWorld'
import { getDeviceId } from '../lib/deviceId'
import { assignDiscoveryCandidate, startDiscovery, stopDiscovery } from '../lib/discoveryClient'
import { getTranslator, hasClientTranslator } from '../lib/clientTranslator'
import { randomId } from '../lib/id'
import { findLogicalDeviceUsage } from '../lib/logicalDeviceUsage'
import { capabilitiesLabel, catalogText, installableCatalog, PLUGIN_CATALOG, pluginKind, pluginName } from '../lib/pluginCatalog'
import { listenToPortByHardwareKey } from '../lib/webMidi'
import { listMidiInputs, listMidiOutputs, sendCcSequence } from '../lib/webMidiOutput'
import { getHostUrl } from '../lib/hostUrl'
import { useDevicesStore } from '../store/useDevicesStore'
import { useDeviceTransportConfigStore } from '../store/useDeviceTransportConfigStore'
import { useDiscoverySessionStore } from '../store/useDiscoverySessionStore'
import type { NewDevicePrefill } from '../store/useHardwareSetupWizardStore'
import { useLogicalDevicesStore } from '../store/useLogicalDevicesStore'
import { usePluginsStore } from '../store/usePluginsStore'
import { useSongVariantsStore } from '../store/useSongVariantsStore'
import { useSongsStore } from '../store/useSongsStore'
import { useBackHandler } from '../lib/backNavigation'
import { INPUT, INPUT_FREE } from './ui/styles'
import { Button, PrepTier } from './ui'
import { useTranslation } from 'react-i18next'

const TOTAL_STEPS = 4

interface Draft {
  id: string
  name: string
  capability: string | null
  pluginId: string | null
  executionTarget: string | null
}

function draftFrom(device: LogicalDevice | null, prefill?: NewDevicePrefill | null): Draft {
  if (device) return { ...device }
  if (prefill) return { id: randomId(), name: prefill.name, capability: prefill.capability, pluginId: prefill.pluginId, executionTarget: null }
  return { id: randomId(), name: '', capability: null, pluginId: null, executionTarget: null }
}

interface MidiEvent {
  cc: number
  value: number
  t: number
}

function FeedLine({ events }: { events: MidiEvent[] | undefined }) {
  if (!events || events.length === 0) return <span className="text-ink-faint/60 italic">{i18n.t('hardware:wiz.waiting')}</span>
  return <span className="font-mono text-xs text-accent">{events.map((e) => `CC${e.cc}=${e.value}`).join(' · ')}</span>
}

/** Step 1 - name the device, with the existing roster shown for context (so a name that
 * collides with something a song already targets is an informed choice, not a surprise). */
function NameStep({ draft, onChange, onNext, onCancel }: { draft: Draft; onChange: (draft: Draft) => void; onNext: () => void; onCancel: () => void }) {
  const { t } = useTranslation('hardware')
  const existing = useLogicalDevicesStore((state) => state.devices)
  const variants = useSongVariantsStore((state) => state.variants)
  const songs = useSongsStore((state) => state.songs)
  const installed = usePluginsStore((state) => state.installed)

  function pluginNameOf(pluginId: string | null): string {
    const plugin = pluginId ? installed.find((p) => p.id === pluginId) : undefined
    return (plugin && pluginName(plugin)) || pluginId || t('wiz.noType')
  }

  return (
    <div className="flex flex-col gap-4">
      <label className="flex flex-col gap-1 text-sm text-ink-soft">
        {t('wiz.name')}
        <input
          type="text"
          autoFocus
          value={draft.name}
          onChange={(e) => onChange({ ...draft, name: e.target.value })}
          placeholder={t('wiz.namePlaceholder')}
          className={`h-form px-3 text-base placeholder:text-ink-faint ${INPUT}`}
        />
      </label>

      {existing.length > 0 && (
        <div className="flex flex-col gap-1">
          <p className="text-xs font-bold uppercase tracking-widest text-ink-faint">{t('wiz.existing')}</p>
          {existing.map((device) => {
            const usage = findLogicalDeviceUsage(device.id, variants, songs)
            return (
              <div key={device.id} className="rounded-control bg-control px-3 py-2 text-xs text-ink-soft">
                <span className="font-medium">{device.name}</span> · {pluginNameOf(device.pluginId)}
                {usage.length > 0 && (
                  <span className="text-ink-faint">{t('usedIn', { songs: usage.map((u) => u.songTitle).join(', ') })}</span>
                )}
              </div>
            )
          })}
        </div>
      )}

      <div className="flex justify-between">
        <Button onClick={onCancel}>
          {t('cancel')}
        </Button>
        <Button variant="primary" onClick={onNext} disabled={!draft.name.trim()}>
          {t('wiz.next')}
        </Button>
      </div>
    </div>
  )
}

/** Step 2 - device type. Picking a catalog entry installs it (if not already) right here and
 * derives the device's capability from it - no separate trip to the Plugins tab needed. */
function TypeStep({
  draft,
  onChange,
  onNext,
  onBack,
}: {
  draft: Draft
  onChange: (draft: Draft) => void
  onNext: () => Promise<void>
  onBack: () => void
}) {
  const { t } = useTranslation('hardware')
  const installed = usePluginsStore((state) => state.installed)
  const [saving, setSaving] = useState(false)

  async function next() {
    setSaving(true)
    await onNext()
    setSaving(false)
  }

  return (
    <div className="flex flex-col gap-4">
      <p className="text-xs text-ink-faint">{t('wiz.whichType')}</p>
      <div className="flex flex-col gap-2">
        {/* A device already set up on a test plugin keeps showing its type. */}
        {/* Gear only (Marco, 2026-10-16): Add-ons like Sprachausgabe are no device. */}
        {PLUGIN_CATALOG.filter((candidate) => candidate.id === draft.pluginId || (installableCatalog().includes(candidate) && pluginKind(candidate) !== 'extensions')).map((candidate) => {
          const alreadyInstalled = installed.some((p) => p.id === candidate.id)
          const selected = draft.pluginId === candidate.id
          return (
            <button
              key={candidate.id}
              type="button"
              onClick={() => onChange({ ...draft, pluginId: candidate.id, capability: candidate.capabilities[0] ?? null })}
              className={`flex items-center justify-between gap-3 rounded-control border px-3 py-3 text-left text-sm ${
                selected ? 'border-accent bg-control-strong text-ink' : 'border-transparent bg-control text-ink-soft [@media(hover:hover)]:hover:bg-control-hover'
              }`}
            >
              <span>
                {pluginName(candidate)}
                <span className="ml-2 text-xs text-ink-faint">{capabilitiesLabel(candidate.capabilities)}</span>
              </span>
              {!alreadyInstalled && <span className="shrink-0 text-xs text-ink-faint">{t('wiz.willInstall')}</span>}
            </button>
          )
        })}
      </div>
      <div className="flex justify-between">
        <Button onClick={onBack}>
          {t('wiz.back')}
        </Button>
        <Button variant="primary" onClick={() => void next()} disabled={!draft.pluginId || saving}>
          {saving ? t('wiz.saving') : t('wiz.next')}
        </Button>
      </div>
    </div>
  )
}

/** Step 3 - connection. Auto-discovery reuses Discovery Mode's own bandwide session/broadcast
 * (started fresh for this step, stopped when the wizard closes), filtered down to candidates
 * matching this device's chosen plugin and labeled by which participant reported them - a
 * tablet, the Host, or this device itself. A resolved/manually-picked candidate whose
 * gateway is a *different* device still needs that device to self-write its own
 * DeviceTransportConfig (unchanged Discovery Mode behavior, useHardwareDetection.ts's
 * resolveDiscoveryWins already does this regardless of which UI started the session) - this step
 * just reflects that state rather than pretending it's instantly done. Manual override
 * (execution target + transport fields) stays available throughout, same shape
 * TransportConfigForm/BindingEditor already offered before this wizard replaced them.
 */
function ConnectionStep({
  draft,
  device,
  onNext,
  onBack,
}: {
  draft: Draft
  device: LogicalDevice | null
  onNext: () => void
  onBack: () => void
}) {
  const { t } = useTranslation('hardware')
  const workspaceId = useDiscoverySessionStore((state) => state.workspaceId)
  const session = useDiscoverySessionStore((state) => state.session)
  const installed = usePluginsStore((state) => state.installed)
  const devices = useDevicesStore((state) => state.devices)
  const saveDevice = useLogicalDevicesStore((state) => state.save)
  const saveTransportConfig = useDeviceTransportConfigStore((state) => state.save)
  const [feeds, setFeeds] = useState<Record<string, MidiEvent[]>>({})
  const [sendingKey, setSendingKey] = useState<string | null>(null)
  const [assigningKey, setAssigningKey] = useState<string | null>(null)
  const world = useTargetWorld()
  const hostApp = hostTargetOf(world)
  const [manualTarget, setManualTarget] = useState(migrateExecutionTarget(device?.executionTarget, world.currentHostId) ?? '')
  // What this device (or, for a Host device, the host) already has - shown again when editing.
  const configs = useDeviceTransportConfigStore((state) => state.configs)
  const existingConfig = configs.find((c) => c.id === `${isHostTarget(device?.executionTarget, world) ? hostApp : getDeviceId()}:${draft.id}`)
  const [manualTransportId, setManualTransportId] = useState(existingConfig?.transportId ?? '')
  const [manualValues, setManualValues] = useState<Record<string, string>>(existingConfig?.values ?? {})
  // Transport fields are filled in where the device runs: on this tablet for itself, and - since the
  // Host has no screen - from any tablet for a Host device (OSC host and port, #484).
  const configTarget = manualTarget === getDeviceId() || isHostTarget(manualTarget, world) ? manualTarget : null

  const plugin = installed.find((p) => p.id === draft.pluginId) ?? null
  const candidates = session.candidates.filter((c) => c.matchedPluginId === draft.pluginId)
  const identifyingHere = session.identifying?.logicalDeviceId === draft.id ? session.identifying : null

  useEffect(() => {
    void startDiscovery(workspaceId, getDeviceId())
    return () => void stopDiscovery(workspaceId)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    let cancelled = false
    const stops: (() => void)[] = []
    for (const candidate of candidates) {
      if (!candidate.hardwareKey.startsWith('webmidi:') || candidate.reporterId !== getDeviceId()) continue
      void listenToPortByHardwareKey(candidate.hardwareKey, (data) => {
        if (cancelled) return
        const status = data[0] ?? 0
        if ((status & 0xf0) !== 0xb0) return
        const event: MidiEvent = { cc: data[1] ?? 0, value: data[2] ?? 0, t: Date.now() }
        setFeeds((prev) => ({ ...prev, [candidate.hardwareKey]: [...(prev[candidate.hardwareKey] ?? []).slice(-3), event] }))
      }).then((stop) => (stop && !cancelled ? stops.push(stop) : stop?.()))
    }
    return () => {
      cancelled = true
      stops.forEach((stop) => stop())
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [candidates.map((c) => c.hardwareKey).join(',')])

  function reporterLabel(reporterId: string): string {
    if (reporterId === getDeviceId()) return t('thisDevice')
    if (isHostTarget(reporterId, world)) return t('server')
    return devices.find((d) => d.id === reporterId)?.name ?? reporterId
  }

  const namePattern = plugin?.hardwareIds.find(
    (id): id is Extract<HardwareId, { kind: 'webmidi' }> => id.kind === 'webmidi' && !!id.namePattern,
  )?.namePattern

  async function sendTrigger(hardwareKey: string) {
    if (!namePattern || !identifyingHere) return
    setSendingKey(hardwareKey)
    await sendCcSequence(namePattern, identifyingHere.matchCcSequence)
    setSendingKey(null)
  }

  async function claimCandidate(reporterId: string, hardwareKey: string) {
    setAssigningKey(hardwareKey)
    await assignDiscoveryCandidate(workspaceId, reporterId, hardwareKey, draft.id)
    setAssigningKey(null)
  }

  async function saveManual() {
    await saveDevice({ id: draft.id, name: draft.name, capability: draft.capability ?? 'midi-input', pluginId: draft.pluginId, executionTarget: manualTarget || null })
    if (configTarget && manualTransportId) {
      await saveTransportConfig({
        id: `${configTarget}:${draft.id}`,
        deviceId: configTarget,
        logicalDeviceId: draft.id,
        transportId: manualTransportId,
        values: manualValues,
      })
    }
  }

  const transport = plugin?.transports.find((t) => t.id === manualTransportId)
  const resolvedTarget = device?.executionTarget ?? null

  return (
    <div className="flex flex-col gap-4">
      {resolvedTarget && (
        <p className="rounded-control bg-control-strong px-3 py-2 text-sm text-ink">
          {t('wiz.connectedTo', { target: reporterLabel(resolvedTarget) })}
          {/* The Host has no screen to register from - nothing to wait for there. */}
          {resolvedTarget !== getDeviceId() && !isHostTarget(resolvedTarget, world) && (
            <span className="text-ink-faint">{t('wiz.waitsSelf')}</span>
          )}
        </p>
      )}

      {identifyingHere && (
        <div className="flex flex-col gap-2 rounded-container border border-accent/40 bg-control px-3 py-3">
          <p className="text-sm font-semibold text-ink">{catalogText(identifyingHere.instruction)}</p>
          {candidates
            .filter((c) => c.status === 'identifying')
            .map((c) => (
              <div key={`${c.reporterId}:${c.hardwareKey}`} className="flex items-center justify-between gap-2 rounded-control bg-control-strong px-2 py-2 text-xs">
                <div className="flex flex-col gap-0.5">
                  <span className="text-ink-soft">
                    {c.name || c.hardwareKey} <span className="text-ink-faint">{t('wiz.via', { reporter: reporterLabel(c.reporterId) })}</span>
                  </span>
                  <FeedLine events={feeds[c.hardwareKey]} />
                </div>
                {namePattern && c.reporterId === getDeviceId() && (
                  <Button variant="primary" className="shrink-0" onClick={() => void sendTrigger(c.hardwareKey)} disabled={sendingKey === c.hardwareKey}>
                    {sendingKey === c.hardwareKey ? t('wiz.sending') : t('wiz.sendNow')}
                  </Button>
                )}
              </div>
            ))}
        </div>
      )}

      <div className="flex flex-col gap-1">
        <p className="text-xs font-bold uppercase tracking-widest text-ink-faint">{t('wiz.detected')}</p>
        {candidates.length === 0 && <p className="text-xs text-ink-faint">{t('wiz.noneDetected')}</p>}
        {candidates.map((c) => (
          <div key={`${c.reporterId}:${c.hardwareKey}`} className="flex items-center justify-between gap-2 rounded-control bg-control px-3 py-2 text-xs">
            <div className="flex flex-col gap-0.5">
              <span className="text-ink-soft">
                {c.name || c.hardwareKey} <span className="text-ink-faint">{t('wiz.via', { reporter: reporterLabel(c.reporterId) })}</span>
              </span>
              {c.reporterId === getDeviceId() && <FeedLine events={feeds[c.hardwareKey]} />}
            </div>
            {c.assignedLogicalDeviceId === draft.id ? (
              <span className="shrink-0 text-ink-faint">{c.status}</span>
            ) : (
              <Button variant="primary" className="shrink-0" onClick={() => void claimCandidate(c.reporterId, c.hardwareKey)} disabled={assigningKey === c.hardwareKey}>
                {assigningKey === c.hardwareKey ? t('wiz.claiming') : t('wiz.use')}
              </Button>
            )}
          </div>
        ))}
      </div>

      <div className="flex flex-col gap-2 rounded-container border border-dashed border-line px-3 py-3">
        <p className="text-xs font-bold uppercase tracking-widest text-ink-faint">{t('wiz.manual')}</p>
        <select
          value={manualTarget}
          onChange={(e) => setManualTarget(e.target.value)}
          className={`min-h-form px-3 text-base ${INPUT}`}
        >
          <option value="">{t('wiz.notSet')}</option>
          <option value={hostApp}>{t('wiz.serverPlugin')}</option>
          {devices.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
              {d.id === getDeviceId() ? t('wiz.thisDevice') : ''}
            </option>
          ))}
        </select>
        {configTarget && plugin && plugin.transports.length > 0 && (
          <>
            <select
              value={manualTransportId}
              onChange={(e) => {
                setManualTransportId(e.target.value)
                setManualValues({})
              }}
              className={`min-h-form px-3 text-base ${INPUT}`}
            >
              <option value="">{t('wiz.chooseTransport')}</option>
              {plugin.transports.map((option) => (
                <option key={option.id} value={option.id}>
                  {catalogText(option.label)}
                </option>
              ))}
            </select>
            {transport && (
              <div className="flex flex-wrap gap-2">
                {transport.fields.map((field) =>
                  field.type === 'midi-output' || field.type === 'midi-input' ? (
                    <MidiOutputPicker
                      inputs={field.type === 'midi-input'}
                      fromHost={configTarget !== getDeviceId()}
                      key={field.key}
                      label={catalogText(field.label)}
                      value={manualValues[field.key] ?? ''}
                      onChange={(id, name) => setManualValues({ ...manualValues, [field.key]: id, [`${field.key}Name`]: name })}
                    />
                  ) : (
                    <label key={field.key} className="flex flex-col gap-1 text-xs text-ink-muted">
                      {catalogText(field.label)}
                      <input
                        type={field.type}
                        value={manualValues[field.key] ?? ''}
                        onChange={(e) => setManualValues({ ...manualValues, [field.key]: e.target.value })}
                        className={`w-32 px-2 py-1 text-base ${INPUT_FREE}`}
                      />
                    </label>
                  ),
                )}
              </div>
            )}
          </>
        )}
        <Button className="self-start" onClick={() => void saveManual()}>
          {t('wiz.save')}
        </Button>
      </div>

      <div className="flex justify-between">
        <Button onClick={onBack}>
          {t('wiz.back')}
        </Button>
        <Button variant="primary" onClick={onNext}>
          {resolvedTarget ? t('wiz.next') : t('wiz.later')}
        </Button>
      </div>
    </div>
  )
}

/** A `midi-output` transport field (#478): this device's connected MIDI outputs to pick from -
 * the MIDI-Clock device has no name to detect its port by. The name is stored too, to find the
 * port again when Android hands out a new id after a replug. */
/** The connected MIDI outputs - or, with `inputs`, the inputs (a MIDI controller, #547). */
/** A host's own MIDI ports (#964), by name - a host opens a port by its name. Null when it cannot be asked (no host, or a host without MIDI). */
async function hostMidiPorts(inputs: boolean): Promise<{ id: string; name: string }[] | null> {
  const base = getHostUrl()
  if (!base) return null
  try {
    const response = await fetch(`${base}/host/midi/ports`)
    if (!response.ok) return null
    const ports = (await response.json()) as { inputs?: unknown; outputs?: unknown }
    const names = inputs ? ports.inputs : ports.outputs
    return Array.isArray(names) ? names.filter((n): n is string => typeof n === 'string').map((name) => ({ id: name, name })) : null
  } catch {
    return null
  }
}

/** `fromHost`: the device runs on a host - its ports are the host's, not this device's. */
function MidiOutputPicker({ label, value, onChange, inputs = false, fromHost = false }: { label: string; value: string; onChange: (id: string, name: string) => void; inputs?: boolean; fromHost?: boolean }) {
  const { t } = useTranslation('hardware')
  const [outputs, setOutputs] = useState<{ id: string; name: string }[] | null>(null)
  useEffect(() => {
    let cancelled = false
    void (fromHost ? hostMidiPorts(inputs).then((list) => list ?? []) : inputs ? listMidiInputs() : listMidiOutputs()).then((list) => {
      if (!cancelled) setOutputs(list)
    })
    return () => {
      cancelled = true
    }
  }, [inputs, fromHost])
  return (
    <label className="flex w-full flex-col gap-1 text-xs text-ink-muted">
      {label}
      <select
        value={value}
        onChange={(e) => onChange(e.target.value, outputs?.find((o) => o.id === e.target.value)?.name ?? '')}
        className={`min-h-form px-3 text-base ${INPUT}`}
      >
        <option value="">
          {outputs === null
            ? t(inputs ? 'wiz.searchInputs' : 'wiz.searchOutputs')
            : outputs.length === 0
              ? t(inputs ? 'wiz.noInput' : 'wiz.noOutput')
              : t(inputs ? 'wiz.chooseInput' : 'wiz.chooseOutput')}
        </option>
        {outputs?.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
      </select>
    </label>
  )
}

/** Step 4 - verify. Reuses the exact "Testen" action TransportConfigForm already had - only
 * meaningful on whichever device actually executes this role. */
function VerifyStep({ draft, device, onBack, onFinish }: { draft: Draft; device: LogicalDevice | null; onBack: () => void; onFinish: () => void }) {
  const { t } = useTranslation('hardware')
  const installed = usePluginsStore((state) => state.installed)
  const world = useTargetWorld()
  const [testResult, setTestResult] = useState<string | null>(null)
  const executionTarget = device?.executionTarget ?? null
  const canTestHere = executionTarget === getDeviceId() && draft.capability && hasClientTranslator(installed, draft.capability)

  async function runTest() {
    if (!draft.capability) return
    setTestResult('…')
    // The device being set up - with two of the same kind the test went to the first (#408 review).
    const result = await getTranslator(draft.capability)?.({ type: 'test', payload: {}, logicalDeviceId: draft.id })
    setTestResult(result ? `${result.status}${result.message ? `: ${result.message}` : ''}` : t('wiz.noTranslator'))
  }

  return (
    <div className="flex flex-col gap-4">
      {draft.capability === CAPABILITIES.midiController ? (
        // A controller only listens - nothing to send as a test; its buttons are tried out there.
        <p className="text-sm text-ink-faint">{t('wiz.controllerCheck')}</p>
      ) : canTestHere ? (
        <div className="flex items-center gap-3">
          <Button onClick={() => void runTest()}>
            {t('wiz.test')}
          </Button>
          {testResult && <span className="text-sm text-ink-faint">{testResult}</span>}
        </div>
      ) : executionTarget ? (
        <p className="text-sm text-ink-faint">
          {t(isHostTarget(executionTarget, world) ? 'wiz.runsOnServer' : 'wiz.runsElsewhere')}
        </p>
      ) : (
        <p className="text-sm text-ink-faint">{t('wiz.noConnection')}</p>
      )}

      <div className="flex justify-between">
        <Button onClick={onBack}>
          {t('wiz.back')}
        </Button>
        <Button variant="primary" onClick={onFinish}>
          {t('wiz.done')}
        </Button>
      </div>
    </div>
  )
}

/**
 * Guided setup for one piece of hardware - name it, pick its type (installing the matching
 * plugin inline), connect it (Discovery Mode's auto-discovery, filtered to this device, plus a
 * manual fallback), verify it works. Replaces the old flat LogicalDeviceList/BindingEditor/
 * HardwareSetupList/standalone DiscoveryWizard with one step-by-step flow, mirroring Home
 * Assistant's "add integration" pattern (Marco, explicit request).
 *
 * `device: null` starts a blank draft at Step 1 - the "+ Neues Gerät" path. Passing an existing
 * `LogicalDevice` (the device list's "Einrichten") resumes editing it, prefilled at every step,
 * but starts further in since Name/Type are usually already settled and what someone reopening
 * an existing device almost always wants is the connection: Step 3 if a type/plugin is already
 * chosen, Step 2 if only the name exists yet. Every step still has its own "Zurück" wired to the
 * previous step number regardless of where the wizard started, so nothing is actually skipped -
 * only not shown first. Nothing is written until Step 2 (the first point a valid `capability`
 * exists) - abandoning the wizard before then leaves nothing behind; abandoning any later step
 * leaves exactly what was set, which is also how "skip - the gear isn't here yet, finish later"
 * works: there's no separate skip codepath, just an incomplete-but-real Logical Device the
 * Hardware tab flags accordingly.
 *
 * `initialDraft` (only meaningful when `device` is null) starts the same way an existing device
 * would: at Step 2 with a name and plugin already filled in, one click from being saved. Fed by
 * useHardwareSetupWizardStore.ts - useHardwareDetection.ts's "no matching role yet" dialog offers
 * to create one on the spot instead of just telling the musician where to go look, and this is
 * what that "yes, create it" answer opens into.
 */
export function DeviceSetupWizard({
  device,
  initialDraft,
  onClose,
}: {
  device: LogicalDevice | null
  initialDraft?: NewDevicePrefill | null
  onClose: () => void
}) {
  const { t } = useTranslation('hardware')
  useBackHandler(onClose)
  // Pinned to the visible area, so the on-screen keyboard never hides the fields or the bottom row.
  const visible = useSettledVisualViewport()
  const [step, setStep] = useState(() => (device ? (device.pluginId ? 3 : 2) : initialDraft ? 2 : 1))
  const [draft, setDraft] = useState<Draft>(() => draftFrom(device, initialDraft))
  const saveDevice = useLogicalDevicesStore((state) => state.save)
  const installPlugin = usePluginsStore((state) => state.install)
  const installed = usePluginsStore((state) => state.installed)
  // Reflects live saves (e.g. a Discovery win writing executionTarget) back into the wizard -
  // `device` itself never re-renders once passed in as a prop.
  const liveDevice = useLogicalDevicesStore((state) => state.devices.find((d) => d.id === draft.id) ?? null)

  async function advanceFromType() {
    const plugin = PLUGIN_CATALOG.find((p) => p.id === draft.pluginId)
    if (!plugin || !draft.capability) return
    if (!installed.some((p) => p.id === plugin.id)) {
      await installPlugin({ ...plugin, enabled: true, installedAt: Date.now() } as PluginInstallation)
    }
    await saveDevice({ id: draft.id, name: draft.name, capability: draft.capability, pluginId: draft.pluginId, executionTarget: draft.executionTarget })
    setStep(3)
  }

  return (
    // A wizard is set-up (docs/15 D10): the Vorbereitung tier.
    <PrepTier>
    <div className="fixed inset-0 z-dialog flex items-center justify-center overflow-y-auto bg-scrim/60 sb-pad-safe" style={visibleArea(visible)} onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <div className="flex max-h-full w-full max-w-2xl flex-col overflow-hidden rounded-container border border-line bg-surface shadow-sb">
        {/* One way out per step, in its bottom row (docs/15 D6) - the × that sat here is gone. */}
        <div className="border-b border-line px-4 py-3">
          <h2 className="text-lg font-bold text-ink">{t('wiz.title')}</h2>
          <p className="text-sm text-ink-faint">
            {t('wiz.step', { step, total: TOTAL_STEPS, title: t(`wiz.steps.${step as 1 | 2 | 3 | 4}`) })}
          </p>
        </div>

        <div className="flex-1 overflow-y-auto p-4">
          {step === 1 && <NameStep draft={draft} onChange={setDraft} onNext={() => setStep(2)} onCancel={onClose} />}
          {step === 2 && (
            <TypeStep draft={draft} onChange={setDraft} onBack={() => setStep(1)} onNext={advanceFromType} />
          )}
          {step === 3 && (
            <ConnectionStep draft={draft} device={liveDevice} onBack={() => setStep(2)} onNext={() => setStep(4)} />
          )}
          {step === 4 && <VerifyStep draft={draft} device={liveDevice} onBack={() => setStep(3)} onFinish={onClose} />}
        </div>
      </div>
    </div>
    </PrepTier>
  )
}
