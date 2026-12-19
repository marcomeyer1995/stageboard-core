import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { fieldOptions, payloadFromAnswers, type CommandField, type DeviceCommand } from '../lib/deviceCommands'
import { CONTROL, FOCUS, HOVER } from './ui/styles'
import { askedFields, choiceMapping, initialChoice, mapTo, openValues, valueGroups, type TransformChoice, type TransformRow } from '../lib/signalTransform'
import { Icon } from './Icon'
import { Button, Dialog, Field, Select } from './ui'

/**
 * The transformation table (#740 A3a, Marco 2026-12-16/18): the old device's commands, one row each
 * with how often the uses send it. A tap opens "Werte zuordnen": what the command becomes on the new
 * add-on (one of its commands, or "Löschen") and, per VALUE the uses really send, what it becomes
 * there - one value of one device may fill several fields of the other (Patch 4 -> Rig + Scene).
 * The same value in several cues is asked once. Nothing is applied until "Übernehmen", which only
 * opens once every command and every value is decided.
 */
export function SignalTransformDialog({
  fromName,
  toName,
  rows,
  commandsNew,
  onApply,
  onCancel,
}: {
  fromName: string
  toName: string
  rows: readonly TransformRow[]
  commandsNew: readonly DeviceCommand[]
  onApply: (choices: Map<string, TransformChoice>) => void
  onCancel: () => void
}) {
  const { t } = useTranslation('hardware')
  const [choices, setChoices] = useState(() => new Map(rows.map((row) => [row.type, initialChoice(row, commandsNew)])))
  const [editing, setEditing] = useState<string | null>(null)
  const set = (type: string, choice: TransformChoice) => setChoices((prev) => new Map(prev).set(type, choice))
  const choiceOf = (row: TransformRow): TransformChoice => choices.get(row.type) ?? { kind: 'unset' }
  const decided = rows.filter((row) => choiceMapping(choiceOf(row), commandsNew, row) !== null)
  const uses = (kind: TransformChoice['kind']) => decided.filter((row) => choiceOf(row).kind === kind).reduce((n, row) => n + row.payloads.length, 0)
  const open = rows.length - decided.length
  const editingRow = rows.find((row) => row.type === editing)

  return (
    <>
      <Dialog
        title={t('transform.title')}
        onClose={onCancel}
        size="l"
        closeOnBackdrop={false}
        actions={
          <>
            <Button onClick={onCancel}>{t('cancel')}</Button>
            <Button variant="primary" disabled={open > 0} onClick={() => onApply(choices)}>
              {t('transform.apply')}
            </Button>
          </>
        }
      >
        <p className="text-base text-ink-soft">{t('transform.intro', { from: fromName, to: toName })}</p>
        <ul className="flex flex-col gap-2">
          {rows.map((row) => {
            const choice = choiceOf(row)
            const target = choice.kind === 'map' ? commandsNew.find((c) => c.type === choice.type) : undefined
            const openN = openValues(row, choice, commandsNew)
            const done = choiceMapping(choice, commandsNew, row) !== null
            return (
              <li key={row.type}>
                <button
                  type="button"
                  onClick={() => setEditing(row.type)}
                  className={`flex min-h-form w-full items-center gap-3 bg-control px-4 py-2 text-left text-base text-ink ${CONTROL} ${HOVER} ${FOCUS}`}
                >
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="font-semibold">
                      {fromName}: {row.command?.label ?? t('transform.unknownCommand')}{' '}
                      <span className="font-normal text-ink-faint">· {t('transform.uses', { count: row.payloads.length })}</span>
                    </span>
                    <span className="text-ink-soft">
                      {choice.kind === 'delete'
                        ? t('transform.willDelete')
                        : target
                          ? `${toName}: ${target.label}${openN > 0 ? ` · ${t('transform.valuesOpen', { count: openN })}` : ''}`
                          : t('transform.commandOpen')}
                    </span>
                  </span>
                  {done ? <Icon name="check" /> : <Icon name="expand" />}
                </button>
              </li>
            )
          })}
        </ul>
        <p className="text-base text-ink-soft" role="status">
          {t('transform.summary', { mapped: uses('map'), deleted: uses('delete') })}
          {open > 0 ? ` ${t('transform.open', { count: open })}` : ''}
        </p>
      </Dialog>
      {editingRow && (
        <ValuesSheet
          fromName={fromName}
          toName={toName}
          row={editingRow}
          choice={choiceOf(editingRow)}
          commandsNew={commandsNew}
          onChange={(choice) => set(editingRow.type, choice)}
          onClose={() => setEditing(null)}
        />
      )}
    </>
  )
}

/** "Werte zuordnen": the command's target, then one row per value actually used. */
function ValuesSheet({
  fromName,
  toName,
  row,
  choice,
  commandsNew,
  onChange,
  onClose,
}: {
  fromName: string
  toName: string
  row: TransformRow
  choice: TransformChoice
  commandsNew: readonly DeviceCommand[]
  onChange: (choice: TransformChoice) => void
  onClose: () => void
}) {
  const { t } = useTranslation('hardware')
  const target = choice.kind === 'map' ? commandsNew.find((c) => c.type === choice.type) : undefined
  const asked = choice.kind === 'map' ? askedFields(choice, commandsNew) : []
  const groups = valueGroups(row)
  const describe = (payload: Record<string, unknown>) => row.command?.describe(payload) ?? JSON.stringify(payload)
  const setValue = (key: string, field: string, value: unknown) => {
    if (choice.kind !== 'map') return
    onChange({ ...choice, values: { ...choice.values, [key]: { ...choice.values[key], [field]: value } } })
  }
  return (
    <Dialog title={t('transform.valuesTitle')} onClose={onClose} size="l" closeOnBackdrop={false}>
      <p className="text-base font-semibold text-ink">
        {fromName}: {row.command?.label ?? t('transform.unknownCommand')}
      </p>
      <Select
        label={t('transform.becomes')}
        value={choice.kind === 'map' ? `map:${choice.type}` : choice.kind}
        onChange={(e) => {
          const value = e.target.value
          const command = value.startsWith('map:') ? commandsNew.find((c) => `map:${c.type}` === value) : undefined
          onChange(command ? mapTo(row, command) : value === 'delete' ? { kind: 'delete' } : { kind: 'unset' })
        }}
        options={[
          { value: 'unset', label: t('transform.pick'), disabled: true },
          ...commandsNew.map((c) => ({ value: `map:${c.type}`, label: `${toName}: ${c.label}` })),
          { value: 'delete', label: t('transform.delete') },
        ]}
      />
      {choice.kind === 'map' && target && asked.length > 0 && (
        <ul className="flex flex-col gap-3">
          {groups.map((group) => (
            <li key={group.key} className="flex flex-col gap-2 rounded-container bg-surface p-3 sm:flex-row sm:items-start sm:gap-4">
              <p className="text-base font-semibold text-ink sm:w-2/5 sm:pt-2">
                {describe(group.payload)} <span className="font-normal text-ink-faint">· {t('transform.cues', { count: group.count })}</span>
              </p>
              <div className="flex flex-1 flex-col gap-2">
                {asked.map((field) => (
                  <ValueField key={field.key} field={field} value={choice.values[group.key]?.[field.key]} onChange={(value) => setValue(group.key, field.key, value)} />
                ))}
              </div>
            </li>
          ))}
        </ul>
      )}
      {choice.kind === 'map' && target && asked.length === 0 && <p className="text-base text-ink-soft">{t('transform.noValues')}</p>}
    </Dialog>
  )
}

/** One field of the new command for one value: a select (typed for a text). */
function ValueField({ field, value, onChange }: { field: CommandField; value: unknown; onChange: (value: unknown) => void }) {
  const { t } = useTranslation('hardware')
  const parse = (raw: string): unknown => {
    const parsed = payloadFromAnswers([field], { [field.key]: raw })
    return 'payload' in parsed ? parsed.payload[field.key] : undefined
  }
  if (field.kind === 'text') {
    return (
      <Field
        label={field.label}
        placeholder={field.placeholder}
        defaultValue={typeof value === 'string' ? value : ''}
        onChange={(e) => {
          const raw = e.target.value.trim()
          onChange(raw && parse(raw) !== undefined ? raw : undefined)
        }}
      />
    )
  }
  return (
    <Select
      label={field.label}
      value={value === undefined ? '' : String(value)}
      onChange={(e) => onChange(e.target.value === '' ? undefined : parse(e.target.value))}
      options={[{ value: '', label: t('transform.pick'), disabled: true }, ...fieldOptions(field)]}
    />
  )
}
