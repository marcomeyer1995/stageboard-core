import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { FieldSource } from 'shared-types'
import { fieldOptions, payloadFromAnswers, type CommandField, type DeviceCommand } from '../lib/deviceCommands'
import { choiceMapping, fittingSources, initialChoice, mapTo, type TransformChoice, type TransformRow } from '../lib/signalTransform'
import { Button, Card, Dialog, Field, Select } from './ui'

/**
 * The transformation table (#740 A3a, Marco 2026-12-16): the old device's commands, one row each
 * with how often the uses send it, and what each becomes on the new add-on - one of its commands
 * (each field from an old field or one value for all) or "Löschen". Nothing is applied until
 * "Übernehmen", which only opens once every row is decided.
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
  const set = (type: string, choice: TransformChoice) => setChoices((prev) => new Map(prev).set(type, choice))
  const decided = rows.filter((row) => choiceMapping(choices.get(row.type) ?? { kind: 'unset' }, commandsNew) !== null)
  const uses = (kind: TransformChoice['kind']) => rows.filter((row) => choices.get(row.type)?.kind === kind && decided.includes(row)).reduce((n, row) => n + row.payloads.length, 0)
  const open = rows.length - decided.length

  return (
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
      {rows.map((row) => {
        const choice = choices.get(row.type) ?? { kind: 'unset' }
        const target = choice.kind === 'map' ? commandsNew.find((c) => c.type === choice.type) : undefined
        return (
          <Card key={row.type} className="flex flex-col gap-3">
            <p className="text-base font-semibold text-ink">
              {fromName}: {row.command?.label ?? t('transform.unknownCommand')}{' '}
              <span className="font-normal text-ink-faint">· {t('transform.uses', { count: row.payloads.length })}</span>
            </p>
            <Select
              label={t('transform.becomes')}
              value={choice.kind === 'map' ? `map:${choice.type}` : choice.kind}
              onChange={(e) => {
                const value = e.target.value
                const command = value.startsWith('map:') ? commandsNew.find((c) => `map:${c.type}` === value) : undefined
                set(row.type, command ? mapTo(row, command) : value === 'delete' ? { kind: 'delete' } : { kind: 'unset' })
              }}
              options={[
                { value: 'unset', label: t('transform.pick'), disabled: true },
                ...commandsNew.map((c) => ({ value: `map:${c.type}`, label: `${toName}: ${c.label}` })),
                { value: 'delete', label: t('transform.delete') },
              ]}
            />
            {choice.kind === 'map' &&
              target?.fields.map((field) => (
                <FieldChoice
                  key={field.key}
                  field={field}
                  row={row}
                  source={choice.fields[field.key]}
                  onChange={(source) => set(row.type, { ...choice, fields: { ...choice.fields, [field.key]: source } })}
                />
              ))}
          </Card>
        )
      })}
      <p className="text-base text-ink-soft" role="status">
        {t('transform.summary', { mapped: uses('map'), deleted: uses('delete') })}
        {open > 0 ? ` ${t('transform.open', { count: open })}` : ''}
      </p>
    </Dialog>
  )
}

/** Where one field of the new command gets its value: "wie bisher" from an old field that fits
 * every use, or one value for all (typed for a text). */
function FieldChoice({ field, row, source, onChange }: { field: CommandField; row: TransformRow; source: FieldSource | undefined; onChange: (source: FieldSource | undefined) => void }) {
  const { t } = useTranslation('hardware')
  const [typing, setTyping] = useState(field.kind === 'text' && source !== undefined && 'value' in source)
  const oldLabel = (key: string) => row.command?.fields.find((f) => f.key === key)?.label ?? key
  const fixed = fieldOptions(field)
  const value = source === undefined ? (typing ? 'text' : '') : 'from' in source ? `from:${source.from}` : field.kind === 'text' ? 'text' : `value:${String(source.value)}`
  const parse = (raw: string): unknown => {
    const parsed = payloadFromAnswers([field], { [field.key]: raw })
    return 'payload' in parsed ? parsed.payload[field.key] : undefined
  }
  return (
    <div className="flex flex-col gap-2 pl-4">
      <Select
        label={field.label}
        value={value}
        onChange={(e) => {
          const picked = e.target.value
          setTyping(picked === 'text')
          if (picked.startsWith('from:')) onChange({ from: picked.slice(5) })
          else if (picked.startsWith('value:')) onChange({ value: parse(picked.slice(6)) })
          else onChange(undefined)
        }}
        options={[
          { value: '', label: t('transform.pick'), disabled: true },
          ...fittingSources(field, row).map((key) => ({ value: `from:${key}`, label: t('transform.fromField', { label: oldLabel(key) }) })),
          ...(field.kind === 'text' ? [{ value: 'text', label: t('transform.typeText') }] : fixed.map((o) => ({ value: `value:${o.value}`, label: o.label }))),
        ]}
      />
      {field.kind === 'text' && typing && (
        <Field
          label={t('transform.textFor', { label: field.label })}
          placeholder={field.placeholder}
          defaultValue={source && 'value' in source && typeof source.value === 'string' ? source.value : ''}
          onChange={(e) => {
            const raw = e.target.value.trim()
            onChange(raw && parse(raw) !== undefined ? { value: raw } : undefined)
          }}
        />
      )}
    </div>
  )
}
