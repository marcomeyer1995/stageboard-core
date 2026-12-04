import { z } from 'zod'

/**
 * Cue commands an add-on contributes (`contributes.commands`, docs/32 §3, decided 2026-12-01): what a device of it can be told from a cue, in the
 * musician's words - the event `type` its `event` method handles, the fields of its payload with their ranges, and a short text for the cue's marker.
 * The cue editor builds its dialog from this, so the core keeps no command list for an add-on - one from a repository gets the editor too. Only the
 * base capabilities' commands (`mixer`, `lighting`) and StageBoard's own (`click.extend`) stay in the core.
 */

/** A text in the musician's language: one for all, or one per language (`de`, `en`; the first given is the fallback). */
export const LocalTextSchema = z.union([z.string().min(1).max(200), z.record(z.string().regex(/^[a-z]{2}$/), z.string().max(200)).refine((t) => Object.keys(t).length > 0, 'at least one language')])
export type LocalText = z.infer<typeof LocalTextSchema>

const key = z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,40}$/)
const label = LocalTextSchema

export const CueFieldSchema = z.discriminatedUnion('kind', [
  z.object({ key, label, kind: z.literal('int'), min: z.number().int(), max: z.number().int() }),
  z.object({ key, label, kind: z.literal('number'), min: z.number(), max: z.number(), step: z.number().positive(), unit: z.string().max(10).optional() }),
  z.object({ key, label, kind: z.literal('choice'), options: z.array(z.object({ value: z.union([z.string().max(100), z.number()]), label })).min(1).max(512) }),
  /** `shown`: how its value reads in the cue's text (`{off}` -> "aus"/"an"); absent: yes/no. */
  z.object({ key, label, kind: z.literal('bool'), shown: z.object({ true: LocalTextSchema.or(z.literal('')), false: LocalTextSchema.or(z.literal('')) }).optional() }),
  /** `pattern`: what a valid answer looks like (a regular expression), `invalid`: what to say when it does not. */
  z.object({ key, label, kind: z.literal('text'), placeholder: z.string().max(100).optional(), optional: z.boolean().optional(), pattern: z.string().max(200).optional(), invalid: LocalTextSchema.optional() }),
])
export type CueField = z.infer<typeof CueFieldSchema>

export const CueCommandSchema = z.object({
  label: LocalTextSchema,
  fields: z.array(CueFieldSchema).max(12).default([]),
  /** The cue's short text: `{key}` is the field's value as the musician reads it (a choice's label, a bool's `shown`, a number with its unit). */
  describe: LocalTextSchema,
  /** For a command that sets a lasting state (a rig, a patch): which state - `{key}` is the raw value. Two cues with the same key overwrite each other,
   * and after a section jump the last one before the target is sent again. Absent: a one-off. */
  stateKey: z.string().max(100).optional(),
})
export type CueCommand = z.infer<typeof CueCommandSchema>

/** A text in `language`, else the first one given. */
export function localText(text: LocalText, language: string): string {
  if (typeof text === 'string') return text
  return text[language] ?? text[language.slice(0, 2)] ?? Object.values(text)[0] ?? ''
}

/** A field's value as the musician reads it. */
export function shownValue(field: CueField | undefined, value: unknown, language: string, yesNo: { true: string; false: string }): string {
  if (!field) return value === undefined || value === null ? '' : String(value)
  switch (field.kind) {
    case 'choice': {
      const option = field.options.find((o) => o.value === value || String(o.value) === String(value))
      return option ? localText(option.label, language) : String(value ?? '')
    }
    case 'bool': {
      const shown = field.shown ? field.shown[value === true ? 'true' : 'false'] : undefined
      return shown === undefined ? (value === true ? yesNo.true : yesNo.false) : shown === '' ? '' : localText(shown, language)
    }
    case 'number':
      return value === undefined || value === null ? '' : `${String(value)}${field.unit ? ` ${field.unit}` : ''}`
    default:
      return value === undefined || value === null ? '' : String(value)
  }
}

/** Fills `{key}` placeholders; spaces left over by an empty value are collapsed. */
export function fillTemplate(template: string, value: (key: string) => string): string {
  return template
    .replace(/\{([A-Za-z][A-Za-z0-9_]*)\}/g, (_, k: string) => value(k))
    .replace(/ {2,}/g, ' ')
    .replace(/ +([),.])/g, '$1')
    .trim()
}

/** The cue's short text for its marker. */
export function describeCueCommand(command: CueCommand, payload: Record<string, unknown>, language: string, yesNo: { true: string; false: string }): string {
  return fillTemplate(localText(command.describe, language), (k) => shownValue(command.fields.find((f) => f.key === k), payload[k], language, yesNo))
}

/** The state a command sets, from the raw values - or undefined for a one-off. */
export function cueStateKey(command: CueCommand, payload: Record<string, unknown>): string | undefined {
  return command.stateKey === undefined ? undefined : command.stateKey.replace(/\{([A-Za-z][A-Za-z0-9_]*)\}/g, (_, k: string) => String(payload[k] ?? ''))
}
