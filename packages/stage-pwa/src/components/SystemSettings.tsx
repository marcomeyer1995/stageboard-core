import { Group, Page, Section } from './SettingsLayout'
import { AppVersionSettings } from './AppVersionSettings'
import { AudioSyncSettings } from './AudioSyncSettings'
import { isNativeApp, pairsWithHost } from '../lib/native'
import { DeviceNameSettings } from './DeviceNameSettings'
import { HostUrlSettings } from './HostUrlSettings'
import { SyncIndicator } from './SyncIndicator'
import { TextSizeSettings } from './TextSizeSettings'
import { StatusBarSettingsEntry } from './StatusBarSettings'
import { ThemeSwitcher } from './ThemeSwitcher'
import { WorkspaceHardwareSettings } from './WorkspaceHardwareSettings'
import { HostSettings } from './HostSettings'
import { BackupManager } from './BackupManager'
import { KeybindingSettings } from './KeybindingSettings'
import { LanguageSettings } from './LanguageSettings'
import { FlashSettings } from './FlashSettings'
import { PracticeOutputSettings } from './PracticeOutputSettings'
import { useTranslation } from 'react-i18next'

/*
 * The former "Einstellungen" tab (5-6 screens) split by scope (docs/15 §9 step 3, Marco
 * 2026-10-16): what only this device does, and what the Host does for everyone. The short-
 * lived "Ton & Timing" tab is gone again: latency sits in "Latenz…" (Tablets & Handys), the
 * announcements switch with the Ansagen add-on, the Web Audio test switch in Diagnose. What "Geübt" / "Geprobt" count sits in the Bibliothek beside that sort.
 */

/**
 * System → Dieses Gerät: what only this tablet or phone does, in four cards (Marco 2026-12-08: seven
 * cards, some with a single setting, were too many) - the device itself, what it shows, how it is
 * operated, and what it plays and keeps.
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
    </Page>
  )
}

/** System → Host: the connection, which band its hardware serves, and its backups. */
export function HostPage() {
  const { t } = useTranslation('system')
  return (
    <Page title={t('server.title')} info={t('server.info')}>
      <Group title={t('server.connection')} info={t('server.connectionInfo')}>
        <Section title={t('server.server')}>
          <HostUrlSettings />
        </Section>
        <Section title={t('server.sync')}>
          <SyncIndicator />
        </Section>
      </Group>

      <Group title={t('server.activeBand')} info={t('server.activeBandInfo')} shared>
        <Section title={t('server.activeBandHw')}>
          <WorkspaceHardwareSettings />
        </Section>
      </Group>

      {/* This device as a host (#947, #780): the Android and the desktop app can be one, a browser tab cannot. */}
      {pairsWithHost() && (
        <Group title={t('server.hostGroup')} info={t('server.hostGroupInfo')}>
          <Section title={t('server.hostThisDevice')}>
            <HostSettings />
          </Section>
        </Group>
      )}

      {/* A card like every other topic of the page (2026-10-20: it sat bare below the cards). */}
      <Group title={t('server.backup')} info={t('server.backupInfo')}>
        <BackupManager />
      </Group>
    </Page>
  )
}
