import { useAnnouncementsSwitchStore } from '../lib/useAnnouncementDriver'
import { useBandSettingsStore } from '../store/useBandSettingsStore'
import { Switch } from './ui'
import { useTranslation } from 'react-i18next'

/** Per device (#63): spoken section announcements on or off here - only shown while the band announces at all. */
export function AnnouncementSettings() {
  const { t } = useTranslation('addons')
  const on = useAnnouncementsSwitchStore((state) => state.on)
  const set = useAnnouncementsSwitchStore((state) => state.set)
  const bandOn = useBandSettingsStore((state) => state.settings.announcements?.enabled ?? false)
  if (!bandOn) return null
  return (
    <Switch
      label={t('ann.switch')}
      info={t('ann.switchInfo')}
      checked={on}
      onChange={set}
    />
  )
}
