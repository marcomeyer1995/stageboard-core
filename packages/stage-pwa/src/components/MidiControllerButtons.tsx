import { useEffect, useState } from 'react'
import type { LogicalDevice } from 'shared-types'
import type { Behavior } from '../lib/actions'
import { getDeviceId } from '../lib/deviceId'
import { describeMidiTrigger, sameMidiTrigger, triggerFromEvent, type MidiControllerRule, type MidiMessageKind, type MidiTrigger } from '../lib/midiControllerRules'
import { midiLearn, useHostMidiLearning } from '../lib/useMidiControllers'
import { useTargetWorld } from '../lib/targetWorld'
import { isHostTarget } from 'shared-types'
import { useMidiControllerRulesStore } from '../store/useMidiControllerRulesStore'
import { BehaviorEditor, useDescribeBehavior } from './BehaviorEditor'
import { Icon } from './Icon'
import { AddRow, Button, Dialog, Segmented, Stepper, Switch } from './ui'
import { useTranslation } from 'react-i18next'

function newRuleId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

/**
 * "Knöpfe belegen" for a MIDI controller (#547 step 2, docs/23 §7): its buttons and what each
 * does - band-wide, like the controller device. A button is learned by pressing it on the tablet
 * the controller is plugged into, or entered by hand anywhere.
 */
export function MidiControllerButtonsDialog({ device, onClose }: { device: LogicalDevice; onClose: () => void }) {
  const { t } = useTranslation('hardware')
  const docs = useMidiControllerRulesStore((state) => state.docs)
  const save = useMidiControllerRulesStore((state) => state.save)
  const describeBehavior = useDescribeBehavior()
  const rules = docs.find((d) => d.id === device.id)?.rules ?? []
  const [editing, setEditing] = useState<MidiControllerRule | 'new' | null>(null)
  const world = useTargetWorld()
  // On the tablet the controller is plugged into - or on any device for one plugged into a host: the host sends its buttons to the band.
  const onHost = isHostTarget(device.executionTarget, world)
  const canLearn = device.executionTarget === getDeviceId() || onHost

  const store = (next: MidiControllerRule[]) => save({ id: device.id, rules: next })

  return (
    <Dialog title={t('midi.title', { device: device.name })} onClose={onClose}>
      <div className="flex flex-col gap-3">
        <p className="text-sm text-ink-muted">
          {t('midi.intro')}
        </p>
        {rules.length === 0 ? (
          <p className="text-base text-ink-soft">{t('midi.none')}</p>
        ) : (
          <ul className="flex flex-col gap-2" aria-label={t('midi.list')}>
            {rules.map((rule) => (
              <li key={rule.id} className="flex items-center gap-2 rounded-control bg-control px-3 py-2">
                <button
                  type="button"
                  onClick={() => setEditing(rule)}
                  className="flex min-h-form min-w-0 flex-1 flex-col rounded-control px-2 py-1 text-left [@media(hover:hover)]:hover:bg-control-hover"
                >
                  <span className="text-sm font-bold text-ink-soft">{describeMidiTrigger(rule.trigger)}</span>
                  <span className="text-base text-ink">{describeBehavior(rule.behavior)}</span>
                </button>
                <Button
                  className="w-12 flex-shrink-0"
                  onClick={() => void store(rules.filter((r) => r.id !== rule.id))}
                  aria-label={t('midi.delete', { trigger: describeMidiTrigger(rule.trigger) })}
                >
                  <Icon name="close" />
                </Button>
              </li>
            ))}
          </ul>
        )}
        <AddRow label={t('midi.new')} onClick={() => setEditing('new')} />
      </div>
      {editing && (
        <MidiButtonDialog
          deviceId={device.id}
          initial={editing === 'new' ? null : editing}
          canLearn={canLearn}
          onHost={onHost}
          rules={rules}
          onSave={(rule) => {
            // One button, one meaning: the same button saved again replaces its rule.
            void store([...rules.filter((r) => r.id !== rule.id && !sameMidiTrigger(r.trigger, rule.trigger)), rule])
            setEditing(null)
          }}
          onClose={() => setEditing(null)}
        />
      )}
    </Dialog>
  )
}

const KINDS: { value: MidiMessageKind; label: string }[] = [
  { value: 'note', label: 'Note' },
  { value: 'cc', label: 'CC' },
  { value: 'program', label: 'Program' },
]

/** One button: 1. press it (or enter it), 2. how it behaves and what it does. */
function MidiButtonDialog({
  deviceId,
  initial,
  canLearn,
  onHost,
  rules,
  onSave,
  onClose,
}: {
  deviceId: string
  initial: MidiControllerRule | null
  canLearn: boolean
  /** The controller is plugged into a host: learning keeps the host's stream open. */
  onHost: boolean
  rules: readonly MidiControllerRule[]
  onSave: (rule: MidiControllerRule) => void
  onClose: () => void
}) {
  const { t } = useTranslation('hardware')
  const describeBehavior = useDescribeBehavior()
  const [trigger, setTrigger] = useState<MidiTrigger>(initial?.trigger ?? { message: 'note', channel: 1, number: 60 })
  const [listening, setListening] = useState(!initial && canLearn)
  const [behavior, setBehavior] = useState<Behavior | null>(initial?.behavior ?? null)

  useEffect(() => {
    if (!listening) return
    if (onHost) useHostMidiLearning.getState().set(true)
    midiLearn.capture = (controllerId, event) => {
      if (controllerId !== deviceId) return
      setTrigger(triggerFromEvent(event))
      setListening(false)
    }
    return () => {
      midiLearn.capture = null
      if (onHost) useHostMidiLearning.getState().set(false)
    }
  }, [listening, deviceId, onHost])

  const takenBy = rules.find((r) => r.id !== initial?.id && sameMidiTrigger(r.trigger, trigger))

  return (
    <Dialog
      title={initial ? t('midi.change') : t('midi.new')}
      onClose={onClose}
      actions={
        <>
          <Button onClick={onClose}>{t('cancel')}</Button>
          <Button variant="primary" disabled={listening || !behavior} onClick={() => behavior && onSave({ id: initial?.id ?? newRuleId(), trigger, behavior })}>
            {t('save')}
          </Button>
        </>
      }
    >
      {listening ? (
        <div className="flex flex-col items-center gap-3 rounded-container bg-control p-6 text-center">
          <span className="text-2xl font-bold text-accent">{t('midi.press')}</span>
          <Button onClick={() => setListening(false)}>{t('midi.byHand')}</Button>
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-control bg-control-strong px-3 py-2 text-base font-bold text-ink">{describeMidiTrigger(trigger)}</span>
            {canLearn && <Button onClick={() => setListening(true)}>{t('midi.relearn')}</Button>}
          </div>
          {!canLearn && <p className="text-sm text-ink-muted">{t('midi.learnHere')}</p>}
          <Segmented label={t('midi.kind')} showLabel value={trigger.message} onChange={(message) => setTrigger({ message, channel: trigger.channel, number: trigger.number })} options={KINDS} />
          <Stepper label={t('midi.channelLabel')} unit="" value={trigger.channel} min={1} max={16} step={1} onChange={(channel) => setTrigger({ ...trigger, channel })} />
          <Stepper label={t('midi.number')} unit="" value={trigger.number} min={0} max={127} step={1} onChange={(number) => setTrigger({ ...trigger, number })} />
          {trigger.message === 'cc' && (
            <>
              <Switch
                label={t('midi.onlyValue')}
                checked={trigger.value !== undefined}
                onChange={(on) => setTrigger(on ? { ...trigger, value: 127 } : { message: 'cc', channel: trigger.channel, number: trigger.number })}
                info={t('midi.onlyValueInfo')}
              />
              {trigger.value !== undefined && (
                <Stepper label={t('midi.value')} unit="" value={trigger.value} min={0} max={127} step={1} onChange={(value) => setTrigger({ ...trigger, value })} />
              )}
            </>
          )}
          {takenBy && <p className="text-sm text-warn">{t('midi.taken', { mapping: describeBehavior(takenBy.behavior) })}</p>}
          <BehaviorEditor initial={behavior} onChange={setBehavior} />
        </div>
      )}
    </Dialog>
  )
}
