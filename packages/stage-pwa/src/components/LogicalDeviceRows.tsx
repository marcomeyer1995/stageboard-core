import { useState } from 'react'
import { CAPABILITIES, isHostTarget, type LogicalDevice } from 'shared-types'
import { useTranslation } from 'react-i18next'
import { getDeviceId } from '../lib/deviceId'
import { findLogicalDeviceUsage } from '../lib/logicalDeviceUsage'
import { OSC_INPUT_CAPABILITY } from '../lib/oscInput'
import { pluginKind, pluginName } from '../lib/pluginCatalog'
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
  const knownDevices = useDevicesStore((state) => state.devices)
  const removeButtons = useMidiControllerRulesStore((state) => state.remove)
  const [buttonsFor, setButtonsFor] = useState<LogicalDevice | null>(null)

  function pluginNameOf(pluginId: string | null): string | null {
    const plugin = pluginId ? installed.find((p) => p.id === pluginId) : undefined
    return plugin ? pluginName(plugin) : null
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
              {/* The add-on's own view of this device (docs/36 §6 slot `device.panel`): drawn from its description, bound to the device's live state. */}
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
                    if (!(await confirm(t('deleteConfirm', { name: device.name }), { confirmLabel: t('delete'), danger: true }))) return
                    await remove(device.id)
                    if (device.capability === CAPABILITIES.midiController) void removeButtons(device.id)
                    // Drivers stay out of sight (Marco, 2026-10-16): one no device needs any more is
                    // offered for removal with its last device.
                    const driver = installed.find((p) => p.id === device.pluginId)
                    if (!driver || pluginKind(driver) !== 'drivers' || allDevices.some((d) => d.id !== device.id && d.pluginId === driver.id)) return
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
