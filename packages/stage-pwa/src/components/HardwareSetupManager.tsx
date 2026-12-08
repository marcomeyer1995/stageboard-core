import { useEffect, useState } from 'react'
import type { LogicalDevice } from 'shared-types'
import { useTranslation } from 'react-i18next'
import { Page } from './SettingsLayout'
import { useHardwareSetupWizardStore, type NewDevicePrefill } from '../store/useHardwareSetupWizardStore'
import { useStageMapStore } from '../store/useStageMapStore'
import { BuiltInOutputs } from './BuiltInOutputs'
import { DeviceSetupWizard } from './DeviceSetupWizard'
import { StageMap } from './StageMap'

/**
 * The admin UI #10's issue asked for, redesigned as a guided setup wizard (Marco, explicit
 * request, Home-Assistant-style "add integration" flow): name a device, pick its type
 * (installing the matching plugin inline), connect it (Discovery Mode's auto-discovery or a
 * manual fallback), verify it works - all in `DeviceSetupWizard.tsx`, opened from either "+ Neues
 * Gerät" or an existing device's "Einrichten".
 *
 * There used to be a second, separately scoped "Dieses Gerät" section below the device list for
 * quick inline edits of just this tablet's own transport wiring - dropped (Marco, explicit
 * request) in favor of one single entry point per device: two different places to edit the same
 * connection data was more surface to keep in sync, not less. "Einrichten" reopens the wizard
 * already positioned at Step 3 (Connection) for a device that already has a type, so the common
 * case - tweak this device's port/host - is still a click away, not four.
 */
export function HardwareSetupManager() {
  const { t } = useTranslation('hardware')
  const mapDecides = useStageMapStore((state) => state.loaded && state.setups.length > 0)
  const [editing, setEditing] = useState<LogicalDevice | null | undefined>(undefined) // undefined = wizard closed
  const [newDevicePrefill, setNewDevicePrefill] = useState<NewDevicePrefill | null>(null)
  const pendingPrefill = useHardwareSetupWizardStore((state) => state.prefill)
  const consumePrefill = useHardwareSetupWizardStore((state) => state.consumePrefill)

  // useHardwareDetection.ts's "no matching role yet" dialog offering to create one on the spot
  // (see useHardwareSetupWizardStore.ts) - only reachable while this screen is already showing
  // (that dialog is itself gated to System → Bühnentechnik), so opening straight into it here is safe.
  useEffect(() => {
    if (!pendingPrefill) return
    setNewDevicePrefill(pendingPrefill)
    setEditing(null)
    consumePrefill()
  }, [pendingPrefill, consumePrefill])

  function openBlankWizard(): void {
    setNewDevicePrefill(null)
    setEditing(null)
  }

  function closeWizard(): void {
    setEditing(undefined)
    setNewDevicePrefill(null)
  }

  return (
    <Page title={t('title')} info={t('explain')} wide>
      {/* The map is where the band's gear and its devices are managed (#867, #868): a box's paths with their correction and the
          devices patched to it are in its panel; devices not on the map yet sit in a strip below it. Without a map the old
          per-tablet roles for Klick, Track and Ansagen still decide (docs/31 §6 step 2). "Vorlauf bei Play" moved to Band →
          Wiedergabe (Marco 2026-12-08): it is how the band plays, not where the gear stands. */}
      {!mapDecides && <BuiltInOutputs />}
      <StageMap onSetUpDevice={setEditing} onNewDevice={openBlankWizard} />

      {editing !== undefined && (
        <DeviceSetupWizard device={editing} initialDraft={editing === null ? newDevicePrefill : null} onClose={closeWizard} />
      )}
    </Page>
  )
}
