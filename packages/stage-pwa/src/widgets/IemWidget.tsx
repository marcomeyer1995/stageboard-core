import { useTranslation } from 'react-i18next'
import { useCallback, useMemo, useState } from 'react'
import { MIXER_EVENTS, MIXER_LEVEL_OFF_DB, MIXER_STATE, mapRoute, myMonitorMix, type LogicalDevice, type MixerInput } from 'shared-types'
import { CheckRow } from '../components/ui/CheckRow'
import { useActiveProfile } from '../lib/useActiveProfile'
import { useBaseCapability } from '../lib/useBaseCapability'
import { useShowPart } from '../lib/widgetParts'
import { stageFontSize } from '../lib/stageSize'
import { useContentFontSizeStore } from '../store/useContentFontSizeStore'
import { useDeviceStateStore } from '../store/useDeviceStateStore'
import { useShowStateStore } from '../store/useShowStateStore'
import { useStageMapStore } from '../store/useStageMapStore'
import { DEFAULT_SIZE_RATIO, type IemConfig } from './iemConfig'
import { SizeRatioSlider } from './SizeRatioSlider'

/** The fader's range in dB - what a desk's send knob covers in practice. */
const MIN_DB = -60
const MAX_DB = 10

/** After the hand lets go, how long the fader still shows where the hand left it - until the desk's own value has come back. */
const HOLD_AFTER_RELEASE_MS = 600

/** My mix and the desk inputs it can hear, from the stage map (docs/31): what the widget and its ⋯ menu show. */
function useMyMix() {
  const profile = useActiveProfile()
  const deviceId = useShowStateStore((state) => state.deviceId)
  const equipment = useStageMapStore((state) => state.equipment)
  const setups = useStageMapStore((state) => state.setups)
  const active = useStageMapStore((state) => state.active)
  return useMemo(
    () => myMonitorMix({ equipment, setups, ...(active !== undefined ? { active } : {}) }, { profileId: profile?.id ?? null, deviceId }),
    [equipment, setups, active, profile?.id, deviceId],
  )
}

/**
 * "Mein Monitor-Mix" (architecture review point 2, docs/07 "More Me"): each musician sets the inputs' levels on their own monitor mix. Which mix is
 * mine and what the inputs are comes from the stage map - the desk output whose cable reaches me through an in-ear sender and beltpack (or a wedge),
 * the inputs named after what is plugged in. A fader sends `mixer.setLevel { channel, mix, db }` to the desk: any device whose add-on implements
 * `mixer` (the CQ-18T), wherever it is plugged in (`useBaseCapability`). It shows the desk's **own** state (`level.<ch>.<mix>`, docs/36 §5a): a
 * change on the desk or in its app moves the fader on every device of the band; while a hand is on a fader, the hand wins. Without a way from a desk
 * to me on the map the widget says so - it never guesses a mix.
 */
export function IemWidget({ config }: { config: IemConfig }) {
  const { t } = useTranslation('widgets')
  // Parts left out under "Anzeigen" in the ⋯ menu (Marco, 2026-10-17: declutter every widget).
  const showNames = useShowPart('names')
  const showValues = useShowPart('values')
  const mine = useMyMix()
  // With several desks: the one whose MIDI cable on the stage map reaches the desk of my mix.
  const front = useStageMapStore((state) => state.front)
  const mapEquipment = useStageMapStore((state) => state.equipment)
  const mapSetups = useStageMapStore((state) => state.setups)
  const mapActive = useStageMapStore((state) => state.active)
  const mixerId = mine?.mix.mixerId ?? null
  const onMyDesk = useCallback(
    (device: LogicalDevice) =>
      mixerId !== null && mapRoute({ equipment: mapEquipment, setups: mapSetups, ...(mapActive !== undefined ? { active: mapActive } : {}) }, device.id, front, undefined, device.pluginId)?.equipmentId === mixerId,
    [mixerId, mapEquipment, mapSetups, mapActive, front],
  )
  const desk = useBaseCapability('mixer', onMyDesk)
  // Where a hand holds a fader right now, by input - shown instead of the desk's value until shortly after it lets go.
  const [held, setHeld] = useState<Record<number, number>>({})
  const deskState = useDeviceStateStore((state) => (desk.device ? state.values[desk.device.id] : undefined))
  const [error, setError] = useState<string | null>(null)
  const baseFontSize = useContentFontSizeStore((state) => state.baseFontSize)
  const fontSize = stageFontSize(baseFontSize * (config.sizeRatio ?? DEFAULT_SIZE_RATIO))

  if (!mine) return <p className="text-sm text-ink-muted">{t('iem.noMix')}</p>
  const hidden = new Set(config.hiddenChannels ?? [])
  const inputs = mine.inputs.filter((input) => !hidden.has(input.channel))
  if (inputs.length === 0) return <p className="text-sm text-ink-muted">{t('iem.noInputs', { mix: mine.mix.mix })}</p>
  const deskLevel = (input: MixerInput): number | undefined => {
    const value = deskState?.[MIXER_STATE.level(input.channel, mine.mix.mix)]
    return typeof value === 'number' ? value : undefined
  }
  const release = (input: MixerInput) =>
    setTimeout(() => setHeld((prev) => Object.fromEntries(Object.entries(prev).filter(([channel]) => Number(channel) !== input.channel))), HOLD_AFTER_RELEASE_MS)

  async function setLevel(input: MixerInput, db: number) {
    setHeld((prev) => ({ ...prev, [input.channel]: db }))
    if (desk.engine === 'none') {
      setError(t('iem.noDesk'))
      return
    }
    const result = await desk.send({ type: MIXER_EVENTS.setLevel, payload: { channel: input.channel, mix: mine!.mix.mix, db } })
    setError(result.status === 'error' ? (result.message ?? t('w.error')) : null)
  }

  return (
    <div className="flex h-full w-full flex-col gap-2">
      <div className="flex min-h-0 flex-1 gap-4">
        {inputs.map((input) => {
          const level = held[input.channel] ?? deskLevel(input)
          return (
            <div key={input.channel} className="flex min-w-0 flex-1 flex-col items-center gap-2">
              {showNames && (
                <div className="w-full overflow-hidden">
                  <span style={{ fontSize }} className="block truncate text-center uppercase tracking-wide text-ink-muted">
                    {input.name}
                  </span>
                </div>
              )}
              <input
                type="range"
                min={MIN_DB}
                max={MAX_DB}
                step={1}
                value={Math.max(MIN_DB, level ?? MIN_DB)}
                aria-label={input.name}
                onChange={(e) => void setLevel(input, Number(e.target.value))}
                onPointerUp={() => release(input)}
                onPointerCancel={() => release(input)}
                onKeyUp={() => release(input)}
                // A vertical fader with a 48 px hit area (index.css `.sb-vfader`).
                className="sb-vfader h-full flex-1"
              />
              {showValues && (
                <span style={{ fontSize }} className="font-sb-mono text-ink">
                  {level === undefined ? '–' : level <= MIXER_LEVEL_OFF_DB ? '−∞' : `${Math.round(level)} dB`}
                </span>
              )}
            </div>
          )
        })}
      </div>
      <p className="text-xs text-ink-faint">{t('iem.mixOf', { mix: mine.mix.mix, desk: mine.mix.mixerName })}</p>
      {error && <p className="text-xs text-danger">{error}</p>}
    </div>
  )
}

export function IemConfigPanel({ config, onChange }: { config: IemConfig; onChange: (next: IemConfig) => void }) {
  const { t } = useTranslation('widgets')
  const mine = useMyMix()
  const hidden = new Set(config.hiddenChannels ?? [])
  const toggle = (channel: number) => {
    const next = hidden.has(channel) ? [...hidden].filter((c) => c !== channel) : [...hidden, channel]
    onChange({ ...config, hiddenChannels: next.sort((a, b) => a - b) })
  }
  return (
    <div className="flex flex-col gap-3">
      <SizeRatioSlider label={t('w.size')} ratio={config.sizeRatio ?? DEFAULT_SIZE_RATIO} onChange={(sizeRatio) => onChange({ ...config, sizeRatio })} />
      {mine && mine.inputs.length > 0 && (
        <div className="flex flex-col">
          <span className="text-sm text-ink-muted">{t('iem.channels')}</span>
          {mine.inputs.map((input) => (
            <CheckRow key={input.channel} checked={!hidden.has(input.channel)} onToggle={() => toggle(input.channel)}>
              {input.channel} · {input.name}
            </CheckRow>
          ))}
        </div>
      )}
    </div>
  )
}
