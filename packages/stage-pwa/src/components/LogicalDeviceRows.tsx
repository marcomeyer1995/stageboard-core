import { useState } from 'react'
import { BUILT_IN_OUTPUT_CAPABILITIES, CAPABILITIES, isHostTarget, virtualPortClass, virtualPortIsInput, type LogicalDevice } from 'shared-types'
import { useTranslation } from 'react-i18next'
import { getDeviceId } from '../lib/deviceId'
import { findLogicalDeviceUsage } from '../lib/logicalDeviceUsage'
import { planSignalRemoval, rewriteSignal, rewriteToNewSignal, signalUsage, usageTotal, type SignalRemoval, type SignalUsage } from '../lib/signalRewrite'
import { OSC_INPUT_CAPABILITY } from '../lib/oscInput'
import { catalogEntry, drivesGear, installableCatalog, isTestPlugin, PLUGIN_CATALOG, pluginName } from '../lib/pluginCatalog'
import { commandsFor, type DeviceCommand } from '../lib/deviceCommands'
import { transformChange, transformRows, type TransformChoice, type TransformRow } from '../lib/signalTransform'
import { useTargetWorld } from '../lib/targetWorld'
import { useDeviceTransportConfigStore } from '../store/useDeviceTransportConfigStore'
import { useDevicesStore } from '../store/useDevicesStore'
import { useDialogStore } from '../store/useDialogStore'
import { useLogicalDevicesStore } from '../store/useLogicalDevicesStore'
import { useMidiControllerRulesStore } from '../store/useMidiControllerRulesStore'
import { usePluginsStore } from '../store/usePluginsStore'
import { useSongVariantsStore } from '../store/useSongVariantsStore'
import { useSongsStore } from '../store/useSongsStore'
import { DevicePanelSlots } from './DevicePanelSlots'
import { MidiControllerButtonsDialog } from './MidiControllerButtons'
import { OscInputButtonsDialog } from './OscInputButtons'
import { SignalTransformDialog } from './SignalTransformDialog'
import { ActionMenu } from './ui'

/**
 * The band's Logical Devices - its virtual ports ("Kemper", "Licht", a controller) that songs, cues and widgets address - as rows
 * with their actions (set up, buttons, remove), where the stage map shows them (#868): in the panel of the gear they are patched
 * to, or in the strip of those not on the map yet. Their routing is the map's; the wizard (`DeviceSetupWizard`) sets the rest.
 */
/** The new device's kind option "as before" for a device without a type. */
const SAME_KIND = 'same'

export function LogicalDeviceRows({ devices, onEdit }: { devices: readonly LogicalDevice[]; onEdit: (device: LogicalDevice) => void }) {
  const { t } = useTranslation('hardware')
  const allDevices = useLogicalDevicesStore((state) => state.devices)
  const remove = useLogicalDevicesStore((state) => state.remove)
  const installed = usePluginsStore((state) => state.installed)
  const uninstall = usePluginsStore((state) => state.uninstall)
  const devicesRegistry = useDeviceTransportConfigStore((state) => state.configs)
  const variants = useSongVariantsStore((state) => state.variants)
  const songs = useSongsStore((state) => state.songs)
  const confirm = useDialogStore((state) => state.confirm)
  const promptFields = useDialogStore((state) => state.promptFields)
  const knownDevices = useDevicesStore((state) => state.devices)
  const removeButtons = useMidiControllerRulesStore((state) => state.remove)
  const [buttonsFor, setButtonsFor] = useState<LogicalDevice | null>(null)
  const [transforming, setTransforming] = useState<{
    fromName: string
    toName: string
    rows: TransformRow[]
    commandsNew: DeviceCommand[]
    resolve: (choices: Map<string, TransformChoice> | null) => void
  } | null>(null)

  function pluginNameOf(pluginId: string | null): string | null {
    const plugin = pluginId ? installed.find((p) => p.id === pluginId) : undefined
    return plugin ? pluginName(plugin) : null
  }

  /** Where a signal is used, in words: "3 cues in Song A, Song B, 1 matrix point". */
  function usageText(usage: SignalUsage): string {
    return [
      usage.cues > 0 ? t('signalRewrite.cues', { count: usage.cues, songs: usage.songs.join(', ') }) : null,
      usage.actions > 0 ? t('signalRewrite.actions', { count: usage.actions }) : null,
      usage.widgets > 0 ? t('signalRewrite.widgets', { count: usage.widgets }) : null,
      usage.matrix > 0 ? t('signalRewrite.matrix', { count: usage.matrix }) : null,
    ]
      .filter((part): part is string => part !== null)
      .join(', ')
  }

  /** What "Verwendungen mit löschen" removes, one line per place. */
  function removalText(removal: SignalRemoval): string {
    return [
      removal.cues > 0 ? t('signalRewrite.cues', { count: removal.cues, songs: removal.songs.join(', ') }) : null,
      removal.rigCheck > 0 ? t('signalRewrite.removal.rigCheck', { count: removal.rigCheck }) : null,
      removal.triggers > 0 ? t('signalRewrite.removal.triggers', { count: removal.triggers }) : null,
      removal.switches > 0 ? t('signalRewrite.removal.switches', { count: removal.switches }) : null,
      removal.parts > 0 ? t('signalRewrite.removal.parts', { count: removal.parts }) : null,
      removal.buttons > 0 ? t('signalRewrite.removal.buttons', { count: removal.buttons }) : null,
      removal.matrix > 0 ? t('signalRewrite.matrix', { count: removal.matrix }) : null,
    ]
      .filter((part): part is string => part !== null)
      .map((part) => `• ${part}`)
      .join('\n')
  }

  /** Delete with rewrite (#740 A3a, docs/31 §7a): a signal still in use is never deleted silently -
   * the dialog says how often and where and offers three ways for its uses: move them to a signal
   * of the same kind, to a new one named here, or delete them too (after a list of exactly what
   * goes). Or cancel. Unused: the plain confirm. Null: keep the signal; else it may be deleted now
   * (`created`: the new device its uses moved to). */
  async function askDelete(device: LogicalDevice): Promise<{ created?: LogicalDevice } | null> {
    const usage = signalUsage(device.id)
    if (usageTotal(usage) === 0) return (await confirm(t('deleteConfirm', { name: device.name }), { confirmLabel: t('delete'), danger: true })) ? {} : null
    const targets = allDevices.filter(
      (d) =>
        d.id !== device.id &&
        !BUILT_IN_OUTPUT_CAPABILITIES.includes(d.capability) &&
        virtualPortClass(d.capability) === virtualPortClass(device.capability) &&
        virtualPortIsInput(d.capability) === virtualPortIsInput(device.capability),
    )
    const first = targets[0]
    const answer = await promptFields(
      t('signalRewrite.inUse', { name: device.name }),
      [
        {
          key: 'way',
          type: 'radio',
          label: t('signalRewrite.usedBy', { where: usageText(usage) }),
          options: [
            ...targets.map((d) => ({ value: `to:${d.id}`, label: t('signalRewrite.rewriteTo', { name: d.name }) })),
            { value: 'new', label: t('signalRewrite.newDevice') },
            { value: 'remove', label: t('signalRewrite.removeUses') },
          ],
          defaultValue: first ? `to:${first.id}` : 'new',
        },
      ],
      t('delete'),
    )
    const way = answer?.way
    if (!way) return null
    if (way === 'new') {
      const created = await askNewDevice(device)
      return created ? { created } : null
    }
    if (way === 'remove') return (await askRemoveUses(device)) ? {} : null
    const to = way.startsWith('to:') ? way.slice(3) : null
    if (!to || !targets.some((d) => d.id === to)) return null
    await rewriteSignal(device.id, to)
    return {}
  }

  /** The add-ons a new device for `device` may be of: gear of the same kind (sound, MIDI, light;
   * input or output) - as the device editor offers them, plus the old one's own. */
  function kindsFor(device: LogicalDevice) {
    return PLUGIN_CATALOG.filter((candidate) => {
      const capability = candidate.capabilities[0]
      if (!capability) return false
      if (candidate.id !== device.pluginId && !(installableCatalog().includes(candidate) && (drivesGear(candidate) || isTestPlugin(candidate.id)))) return false
      return virtualPortClass(capability) === virtualPortClass(device.capability) && virtualPortIsInput(capability) === virtualPortIsInput(device.capability)
    })
  }

  /** "Neues Gerät anlegen": the name and the add-on of a new signal of the same kind (default: the
   * old one's), every use moved to it. Another add-on: its commands are its own, so the
   * transformation table asks what each old command becomes (Marco, 2026-12-16). */
  async function askNewDevice(device: LogicalDevice): Promise<LogicalDevice | null> {
    const kinds = kindsFor(device)
    // A device without a type yet can be followed by one without a type too ("wie bisher").
    const same = device.pluginId && kinds.some((k) => k.id === device.pluginId) ? device.pluginId : SAME_KIND
    const options = [...(same === SAME_KIND ? [{ value: SAME_KIND, label: t('signalRewrite.sameKind') }] : []), ...kinds.map((k) => ({ value: k.id, label: pluginName(k) }))]
    let typed = { name: '', kind: same }
    for (;;) {
      const answer = await promptFields(
        t('signalRewrite.newTitle', { name: device.name }),
        [
          { key: 'name', label: t('signalRewrite.newName'), defaultValue: typed.name },
          { key: 'kind', type: 'radio', label: t('signalRewrite.newKind'), options, defaultValue: typed.kind },
        ],
        t('signalRewrite.createAndDelete'),
      )
      if (!answer) return null
      typed = { name: answer.name?.trim() ?? '', kind: answer.kind ?? '' }
      const kind = kinds.find((k) => k.id === typed.kind)
      // A missing name or kind asks again - the dialog never closes on a tap that did nothing.
      if (!typed.name || (!kind && typed.kind !== SAME_KIND)) continue
      if (!kind || kind.id === device.pluginId) return rewriteToNewSignal(device, typed.name)
      const capability = kind.capabilities[0]!
      const rows = transformRows(device.id, commandsFor(device.capability))
      if (rows.length === 0) return rewriteToNewSignal(device, typed.name, kind)
      const commandsNew = commandsFor(capability)
      const choices = await new Promise<Map<string, TransformChoice> | null>((resolve) =>
        setTransforming({ fromName: device.pluginId ? pluginName(catalogEntry(device.pluginId) ?? { id: device.pluginId, name: device.name }) : device.name, toName: pluginName(kind), rows, commandsNew, resolve }),
      )
      setTransforming(null)
      if (!choices) return null
      const change = transformChange(device.id, choices, commandsNew, rows)
      if (!change) return null
      return rewriteToNewSignal(device, typed.name, kind, change)
    }
  }

  /** "Verwendungen mit löschen": only after a list of exactly what goes, confirmed in red. */
  async function askRemoveUses(device: LogicalDevice): Promise<boolean> {
    const { removal } = planSignalRemoval(device.id)
    const ok = await confirm(t('signalRewrite.removal.list', { list: removalText(removal) }), {
      title: t('signalRewrite.removal.title', { name: device.name }),
      confirmLabel: t('signalRewrite.removal.confirm'),
      danger: true,
    })
    if (!ok) return false
    // Planned again from what is stored now: the band may have changed while the dialog was open.
    await planSignalRemoval(device.id).apply()
    return true
  }

  const world = useTargetWorld()
  function targetLabel(executionTarget: string | null): string | null {
    if (!executionTarget) return null
    if (isHostTarget(executionTarget, world)) return t('server')
    if (executionTarget === getDeviceId()) return t('thisDevice')
    // The tablet's name from the Geräte list, never its internal id (System cleanup, 2026-10-16).
    return knownDevices.find((d) => d.id === executionTarget)?.name ?? t('unknownDevice')
  }

  return (
    <div className="flex flex-col gap-2">
      {devices.map((device) => {
        const complete = Boolean(device.pluginId && device.executionTarget)
        const usage = findLogicalDeviceUsage(device.id, variants, songs)
        const hasOwnTransportConfig = devicesRegistry.some((c) => c.logicalDeviceId === device.id && c.deviceId === getDeviceId())
        return (
          <div key={device.id} className="flex items-center gap-3 rounded-control border border-line bg-surface px-3 py-1">
            <div className="min-w-0 flex-1">
              <p className="font-semibold">
                {device.name} <span className="text-xs font-normal text-ink-faint">({complete ? t('complete') : t('incomplete')})</span>
              </p>
              <p className="break-words text-sm text-ink-muted">
                {/* Only what is known - no "—" placeholders (System cleanup, 2026-10-16). */}
                {[pluginNameOf(device.pluginId) ?? t('typeMissing'), targetLabel(device.executionTarget) ?? t('noDevice')].join(' · ')}
                {usage.length > 0 && <span className="text-ink-faint">{t('usedIn', { songs: usage.map((u) => u.songTitle).join(', ') })}</span>}
                {hasOwnTransportConfig && device.executionTarget === getDeviceId() && <span className="text-ink-faint">{t('ownPort')}</span>}
              </p>
              {/* The add-on's own view of this device (docs/32 §9 slot `device.panel`): drawn from its description, bound to the device's live state. */}
              <DevicePanelSlots logicalDeviceId={device.id} pluginId={device.pluginId} />
            </div>
            {/* Actions behind ⋯ like every list row - two buttons beside the text pushed past the
                card on the phone and squeezed the text to a narrow column (2026-10-07). */}
            <ActionMenu
              title={device.name}
              actions={[
                { icon: 'setup', label: t('setUp'), onClick: () => onEdit(device) },
                ...(device.capability === CAPABILITIES.midiController || device.capability === OSC_INPUT_CAPABILITY ? [{ icon: 'keys' as const, label: t('buttons'), onClick: () => setButtonsFor(device) }] : []),
                {
                  icon: 'remove' as const,
                  label: t('remove'),
                  danger: true,
                  onClick: async () => {
                    const deleting = await askDelete(device)
                    if (!deleting) return
                    await remove(device.id)
                    if (device.capability === CAPABILITIES.midiController) void removeButtons(device.id)
                    // The new device is set up next (Marco, 2026-12-16) - and still needs the add-on.
                    if (deleting.created) return onEdit(deleting.created)
                    // An add-on that drives gear and that no device needs any more is offered for
                    // removal with its last device (Marco, 2026-10-16).
                    const driver = installed.find((p) => p.id === device.pluginId)
                    if (!driver || !drivesGear(driver) || allDevices.some((d) => d.id !== device.id && d.pluginId === driver.id)) return
                    if (await confirm(t('driverUnused', { driver: driver.name }), { confirmLabel: t('removeDriver') })) void uninstall(driver.id)
                  },
                },
              ]}
            />
          </div>
        )
      })}

      {buttonsFor &&
        (buttonsFor.capability === OSC_INPUT_CAPABILITY ? (
          <OscInputButtonsDialog device={buttonsFor} onClose={() => setButtonsFor(null)} />
        ) : (
          <MidiControllerButtonsDialog device={buttonsFor} onClose={() => setButtonsFor(null)} />
        ))}
      {transforming && (
        <SignalTransformDialog
          fromName={transforming.fromName}
          toName={transforming.toName}
          rows={transforming.rows}
          commandsNew={transforming.commandsNew}
          onApply={(choices) => transforming.resolve(choices)}
          onCancel={() => transforming.resolve(null)}
        />
      )}
    </div>
  )
}
