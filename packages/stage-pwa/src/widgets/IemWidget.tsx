import { useTranslation } from 'react-i18next'
import { useMemo, useState } from 'react'
import { MIXER_EVENTS, myMonitorMix, type MixerInput } from 'shared-types'
import { CheckRow } from '../components/ui/CheckRow'
import { useActiveProfile } from '../lib/useActiveProfile'
import { useBaseCapability } from '../lib/useBaseCapability'
import { useShowPart } from '../lib/widgetParts'
import { stageFontSize } from '../lib/stageSize'
import { useContentFontSizeStore } from '../store/useContentFontSizeStore'
import { useShowStateStore } from '../store/useShowStateStore'
import { useStageMapStore } from '../store/useStageMapStore'
import { DEFAULT_SIZE_RATIO, type IemConfig } from './iemConfig'
import { SizeRatioSlider } from './SizeRatioSlider'

/** The fader's range in dB - what a desk's send knob covers in practice. */
const MIN_DB = -60
const MAX_DB = 10

/**
 * The levels this device last set, per desk, mix and input - the desk does not report them back, so a fader shows what was sent from here
 * (kept while the app runs; a fader never moved shows no number).
 */
const sentLevels = new Map<string, number>()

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
 * `mixer` (the CQ-18T), wherever it is plugged in (`useBaseCapability`). Without a way from a desk to me on the map the widget says so - it never
 * guesses a mix.
 */
export function IemWidget({ config }: { config: IemConfig }) {
  const { t } = useTranslation('widgets')
  // Parts left out under "Anzeigen" in the ⋯ menu (Marco, 2026-10-17: declutter every widget).
  const showNames = useShowPart('names')
  const showValues = useShowPart('values')
  const mine = useMyMix()
  const desk = useBaseCapability('mixer')
  const [levels, setLevels] = useState<Record<string, number>>({})
  const [error, setError] = useState<string | null>(null)
  const baseFontSize = useContentFontSizeStore((state) => state.baseFontSize)
  const fontSize = stageFontSize(baseFontSize * (config.sizeRatio ?? DEFAULT_SIZE_RATIO))

  if (!mine) return <p className="text-sm text-ink-muted">{t('iem.noMix')}</p>
  const hidden = new Set(config.hiddenChannels ?? [])
  const inputs = mine.inputs.filter((input) => !hidden.has(input.channel))
  if (inputs.length === 0) return <p className="text-sm text-ink-muted">{t('iem.noInputs', { mix: mine.mix.mix })}</p>
  const keyOf = (input: MixerInput) => `${desk.device?.id ?? ''}:${mine.mix.mix}:${input.channel}`

  async function setLevel(input: MixerInput, db: number) {
    const key = keyOf(input)
    sentLevels.set(key, db)
    setLevels((prev) => ({ ...prev, [key]: db }))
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
          const level = levels[keyOf(input)] ?? sentLevels.get(keyOf(input))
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
                value={level ?? 0}
                aria-label={input.name}
                onChange={(e) => void setLevel(input, Number(e.target.value))}
                // Vertical faders: rotating a range input is the only way that stays touch-draggable.
                // Inline style, not Tailwind's own `accent-*` utility: that utility shares our
                // color palette too, so `accent-accent` would be the (confusing) class name.
                style={{ accentColor: 'rgb(var(--sb-accent))' }}
                className="h-full w-2 flex-1 appearance-none rounded-control bg-control-strong [writing-mode:vertical-lr] [direction:rtl]"
              />
              {showValues && (
                <span style={{ fontSize }} className="font-sb-mono text-ink">
                  {level === undefined ? '–' : `${level} dB`}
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
