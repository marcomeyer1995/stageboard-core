import { useState } from 'react'
import { BUILT_IN_OUTPUT_CAPABILITIES, CAPABILITIES, isHostTarget, virtualPortClass, virtualPortIsInput, type LogicalDevice } from 'shared-types'
import { useTranslation } from 'react-i18next'
import { getDeviceId } from '../lib/deviceId'
import { findLogicalDeviceUsage } from '../lib/logicalDeviceUsage'
import { rewriteSignal, signalUsage, usageTotal, type SignalUsage } from '../lib/signalRewrite'
import { OSC_INPUT_CAPABILITY } from '../lib/oscInput'
import { drivesGear, pluginName } from '../lib/pluginCatalog'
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
import { ActionMenu } from './ui'

/**
 * The band's Logical Devices - its virtual ports ("Kemper", "Licht", a controller) that songs, cues and widgets address - as rows
 * with their actions (set up, buttons, remove), where the stage map shows them (#868): in the panel of the gear they are patched
 * to, or in the strip of those not on the map yet. Their routing is the map's; the wizard (`DeviceSetupWizard`) sets the rest.
 */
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
  const alert = useDialogStore((state) => state.alert)
  const knownDevices = useDevicesStore((state) => state.devices)
  const removeButtons = useMidiControllerRulesStore((state) => state.remove)
  const [buttonsFor, setButtonsFor] = useState<LogicalDevice | null>(null)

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

  /** Delete with rewrite (#740 A3a, docs/31 §7a): a signal still in use is never deleted silently -
   * the dialog says how often and where and asks for the signal of the same kind its uses move
   * to, or is cancelled. Unused: the plain confirm. */
  async function askDelete(device: LogicalDevice): Promise<boolean> {
    const usage = signalUsage(device.id)
    if (usageTotal(usage) === 0) return confirm(t('deleteConfirm', { name: device.name }), { confirmLabel: t('delete'), danger: true })
    const targets = allDevices.filter(
      (d) =>
        d.id !== device.id &&
        !BUILT_IN_OUTPUT_CAPABILITIES.includes(d.capability) &&
        virtualPortClass(d.capability) === virtualPortClass(device.capability) &&
        virtualPortIsInput(d.capability) === virtualPortIsInput(device.capability),
    )
    const title = t('signalRewrite.inUse', { name: device.name })
    const first = targets[0]
    if (!first) {
      await alert(t('signalRewrite.noTarget', { where: usageText(usage) }), { title })
      return false
    }
    const answer = await promptFields(
      title,
      [{ key: 'to', type: 'radio', label: t('signalRewrite.usedBy', { where: usageText(usage) }), options: targets.map((d) => ({ value: d.id, label: d.name })), defaultValue: first.id }],
      t('signalRewrite.rewriteAndDelete'),
    )
    const to = answer?.to
    if (!to || !targets.some((d) => d.id === to)) return false
    await rewriteSignal(device.id, to)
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
                    if (!(await askDelete(device))) return
                    await remove(device.id)
                    if (device.capability === CAPABILITIES.midiController) void removeButtons(device.id)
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
    </div>
  )
}
