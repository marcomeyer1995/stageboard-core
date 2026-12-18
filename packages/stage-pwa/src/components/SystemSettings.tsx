import { Group, Page, Section } from './SettingsLayout'
import { AppVersionSettings } from './AppVersionSettings'
import { AudioSyncSettings } from './AudioSyncSettings'
import { isDesktopApp, isNativeApp, pairsWithHost } from '../lib/native'
import { DeviceNameSettings } from './DeviceNameSettings'
import { HostUrlSettings } from './HostUrlSettings'
import { SyncIndicator } from './SyncIndicator'
import { TextSizeSettings } from './TextSizeSettings'
import { StatusBarSettingsEntry } from './StatusBarSettings'
import { ThemeSwitcher } from './ThemeSwitcher'
import { WorkspaceHardwareSettings } from './WorkspaceHardwareSettings'
import { HostSettings } from './HostSettings'
import { NetworkSettings } from './NetworkSettings'
import { BackupManager } from './BackupManager'
import { BandNetworkSettings } from './BandNetworkSettings'
import { KeybindingSettings } from './KeybindingSettings'
import { LanguageSettings } from './LanguageSettings'
import { FlashSettings } from './FlashSettings'
import { PracticeOutputSettings } from './PracticeOutputSettings'
import { DeviceLedgerView } from './DeviceLedgerView'
import { useTranslation } from 'react-i18next'

/*
 * The former "Einstellungen" tab (5-6 screens) split by scope (docs/15 §9 step 3, Marco
 * 2026-10-16): what only this device does, and what the Host does for everyone. The short-
 * lived "Ton & Timing" tab is gone again: latency sits in "Latenz…" (Host & Geräte), the
 * announcements switch with the Ansagen add-on, the Web Audio test switch in Diagnose. What "Geübt" / "Geprobt" count sits in the Bibliothek beside that sort.
 */

/**
 * System → Dieses Gerät: what only this tablet or phone does, in five cards (Marco 2026-12-08: seven
 * cards, some with a single setting, were too many) - the device itself, what it shows, how it is
 * operated, what it plays and keeps, and which host it talks to (#1098).
 */
export function DeviceSettings() {
  const { t } = useTranslation('system')
  return (
    <Page title={t('device.title')} info={t('device.info')}>
      <Group title={t('device.group')} info={t('device.groupInfo')}>
        <Section title={t('device.name')}>
          <DeviceNameSettings />
        </Section>
        {/* Both languages in the title: found also by someone who can't read the current one (#456). */}
        <Section title={t('device.language')}>
          <LanguageSettings />
        </Section>
        {isNativeApp() && (
          <Section title={t('device.version')} info={t('device.versionInfo')}>
            <AppVersionSettings />
          </Section>
        )}
      </Group>

      <Group title={t('device.look')} info={t('device.lookInfo')}>
        <Section title={t('device.theme')} info={t('designs.info')}>
          <ThemeSwitcher />
        </Section>
        <Section title={t('device.textSize')} info={t('device.textSizeInfo')}>
          <TextSizeSettings />
        </Section>
        <Section title={t('device.statusBar')}>
          <StatusBarSettingsEntry />
        </Section>
        <Section title={t('device.flash')} info={t('device.flashInfo')}>
          <FlashSettings />
        </Section>
      </Group>

      <Group title={t('device.controls')} info={t('device.controlsInfo')}>
        <Section title={t('device.pedals')} info={t('device.pedalsInfo')}>
          <KeybindingSettings />
        </Section>
      </Group>

      <Group title={t('device.sound')} info={t('device.soundInfo')}>
        <Section title={t('device.output')} info={t('device.outputInfo')}>
          <PracticeOutputSettings />
        </Section>
        <Section title={t('device.storage')} info={t('device.storageInfo')}>
          <AudioSyncSettings />
        </Section>
      </Group>

      {/* Which host this device talks to, and whether it is one itself (#1098: from the Host tab -
          both are this device's, not the host's). */}
      <Group title={t('device.host')} info={t('device.hostInfo')}>
        {/* The network the devices share (#1133, docs/39 layer 1) - the Android and the desktop app. */}
        {(isNativeApp() || isDesktopApp()) && (
          <Section title={t('network.title')} info={t('network.info')}>
            <NetworkSettings />
          </Section>
        )}
        <Section title={t('server.server')}>
          <HostUrlSettings />
        </Section>
        <Section title={t('server.sync')}>
          <SyncIndicator />
        </Section>
        {/* The Android and the desktop app can be a host (#947, #780), a browser tab cannot. */}
        {pairsWithHost() && (
          <Section title={t('server.hostGroup')} info={t('server.hostGroupInfo')}>
            <HostSettings />
          </Section>
        )}
      </Group>
    </Page>
  )
}

/**
 * System → Host & Geräte (#1098, Marco 2026-12-09): what the host does for everyone - the host
 * itself, which band its hardware serves (until #1116 takes that out of the app), the band's
 * tablets and phones, and its backups. The former "Tablets & Handys" tab lives here now.
 */
export function HostPage() {
  const { t } = useTranslation('system')
  return (
    <Page title={t('server.title')} info={t('server.info')}>
      {/* Where the band's devices and the host meet (#1183) - first, the rest only works inside it. */}
      <Group title={t('bandNet.title')} info={t('bandNet.info')}>
        <BandNetworkSettings />
      </Group>

      <DeviceLedgerView
        inHostCard={
          <Section title={t('server.activeBandHw')} info={t('server.activeBandInfo')}>
            <WorkspaceHardwareSettings />
          </Section>
        }
      />

      {/* A card like every other topic of the page (2026-10-20: it sat bare below the cards). */}
      <Group title={t('server.backup')} info={t('server.backupInfo')}>
        <BackupManager />
      </Group>
    </Page>
  )
}
