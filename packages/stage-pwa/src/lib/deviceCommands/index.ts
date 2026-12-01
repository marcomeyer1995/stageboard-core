import i18n from '../../i18n'
import { CAPABILITIES, cueStateKey, describeCueCommand, localText, type CapabilityId, type CueCommand, type CueField, type ShowCue } from 'shared-types'
import { MIXER_COMMANDS } from './mixers'
import { knownAddons } from '../addonUi/addonRegistry'
import type { CommandField, DeviceCommand } from './types'

export type { CommandField, DeviceCommand } from './types'

/** The click's own command (clientTranslator.ts's `click.extend`). */
const CLICK_COMMANDS: DeviceCommand[] = [
  {
    type: 'click.extend',
    get label() {
      return i18n.t('plugins:cmd.clickExtend')
    },
    fields: [
      {
        key: 'bars',
        get label() {
          return i18n.t('plugins:field.bars')
        },
        kind: 'int',
        min: 1,
        max: 64,
      },
    ],
    describe: (p) => i18n.t('plugins:desc.clickBars', { count: Number(p.bars) }),
  },
]

/** StageBoard's own commands, by capability: the base capabilities' (`mixer`) and the click's. A device's own commands come from its add-on's
 * manifest (`contributes.commands`, `commandsOfAddon`); a device whose add-on implements a base capability takes those too (`commandsFor`). */
const COMMANDS: Record<string, DeviceCommand[]> = {
  [CAPABILITIES.clickTrack]: CLICK_COMMANDS,
  [CAPABILITIES.mixer]: MIXER_COMMANDS,
}

/** The commands a device of this capability understands - its own, then those of every base capability its add-on implements; empty when none
 * are described (the cue dialog then falls back to free-text type and payload). */
export function commandsFor(capability: CapabilityId): DeviceCommand[] {
  const addon = knownAddons().find((candidate) => candidate.capabilities.includes(capability))
  return [...(COMMANDS[capability] ?? []), ...(addon ? commandsOfAddon(addon.contributes.commands) : []), ...(addon?.implements ?? []).flatMap((base) => COMMANDS[base] ?? [])]
}

const yesNo = () => ({ true: i18n.t('plugins:word.yes'), false: i18n.t('plugins:word.no') })

/** A field of an add-on's command in the dialog's shape - its texts read in the language of the moment (getters, #456). */
function dialogField(field: CueField): CommandField {
  const label = { get label() { return localText(field.label, i18n.language) } }
  switch (field.kind) {
    case 'int':
      return Object.assign(label, { key: field.key, kind: 'int' as const, min: field.min, max: field.max })
    case 'number':
      return Object.assign(label, { key: field.key, kind: 'number' as const, min: field.min, max: field.max, step: field.step, ...(field.unit ? { unit: field.unit } : {}) })
    case 'choice':
      return Object.assign(label, {
        key: field.key,
        kind: 'choice' as const,
        get options() {
          return field.options.map((o) => ({ value: o.value, label: localText(o.label, i18n.language) }))
        },
      })
    case 'bool':
      return Object.assign(label, { key: field.key, kind: 'bool' as const })
    case 'text': {
      const pattern = field.pattern ? new RegExp(field.pattern) : null
      const invalid = field.invalid
      return Object.assign(label, {
        key: field.key,
        kind: 'text' as const,
        ...(field.placeholder ? { placeholder: field.placeholder } : {}),
        ...(field.optional ? { optional: true } : {}),
        ...(pattern ? { validate: (value: string) => (pattern.test(value) ? null : invalid ? localText(invalid, i18n.language) : i18n.t('messages:fieldFill', { label: localText(field.label, i18n.language) })) } : {}),
      })
    }
  }
}

/** An add-on's cue commands (`contributes.commands`, shared-types `cueCommands.ts`) in the dialog's shape. */
export function commandsOfAddon(commands: Readonly<Record<string, CueCommand>>): DeviceCommand[] {
  return Object.entries(commands).map(([type, command]) => ({
    type,
    get label() {
      return localText(command.label, i18n.language)
    },
    fields: command.fields.map(dialogField),
    describe: (payload) => describeCueCommand(command, payload, i18n.language, yesNo()),
    ...(command.stateKey !== undefined ? { stateKey: (payload: Record<string, unknown>) => cueStateKey(command, payload)! } : {}),
  }))
}

/** A cue in words for its marker: the command's description, else its raw type. */
export function describeCue(cue: Pick<ShowCue, 'type' | 'payload'>, capability: CapabilityId | undefined): string {
  const command = capability ? commandsFor(capability).find((c) => c.type === cue.type) : undefined
  return command ? command.describe(cue.payload ?? {}) : cue.type
}

/** The dropdown entries for a field: every whole number of its range, the dB steps, the choices,
 * or yes/no - each as the string the dropdown carries plus what it shows. */
export function fieldOptions(field: CommandField): { value: string; label: string }[] {
  switch (field.kind) {
    case 'int':
      return Array.from({ length: field.max - field.min + 1 }, (_, i) => ({ value: String(field.min + i), label: String(field.min + i) }))
    case 'number': {
      const count = Math.floor((field.max - field.min) / field.step) + 1
      return Array.from({ length: count }, (_, i) => {
        const v = Math.round((field.min + i * field.step) * 100) / 100
        return { value: String(v), label: field.unit ? `${v} ${field.unit}` : String(v) }
      })
    }
    case 'choice':
      return field.options.map((o) => ({ value: String(o.value), label: o.label }))
    case 'bool':
      return [
        { value: 'true', label: i18n.t('plugins:word.yes') },
        { value: 'false', label: i18n.t('plugins:word.no') },
      ]
    case 'text':
      return []
  }
}

/** Whether a field still needs an answer before the cue can be saved. */
export function fieldAnswered(field: CommandField, answer: string | undefined): boolean {
  return (field.kind === 'text' && field.optional === true) || (answer ?? '').trim() !== ''
}

/**
 * The payload from the dialog's text answers - numbers parsed (a comma is a decimal point) and
 * range-checked, choices mapped back to their typed value, yes/no to a boolean. An error message
 * names the field when an answer doesn't fit.
 */
export function payloadFromAnswers(fields: readonly CommandField[], answers: Record<string, string>): { payload: Record<string, unknown> } | { error: string } {
  const payload: Record<string, unknown> = {}
  for (const field of fields) {
    const raw = (answers[field.key] ?? '').trim()
    switch (field.kind) {
      case 'int': {
        const n = Number(raw)
        if (!raw || !Number.isInteger(n) || n < field.min || n > field.max) return { error: i18n.t('messages:fieldInt', { label: field.label, min: field.min, max: field.max }) }
        payload[field.key] = n
        break
      }
      case 'number': {
        const n = Number(raw.replace(',', '.'))
        if (!raw || !Number.isFinite(n)) return { error: (field.unit ? i18n.t('messages:fieldNumberUnit', { label: field.label, unit: field.unit }) : i18n.t('messages:fieldNumber', { label: field.label })) }
        payload[field.key] = n
        break
      }
      case 'choice': {
        const option = field.options.find((o) => String(o.value) === raw)
        if (!option) return { error: i18n.t('messages:fieldChoose', { label: field.label }) }
        payload[field.key] = option.value
        break
      }
      case 'bool':
        payload[field.key] = raw === 'true'
        break
      case 'text': {
        if (!raw && !field.optional) return { error: i18n.t('messages:fieldFill', { label: field.label }) }
        const problem = raw ? (field.validate?.(raw) ?? null) : null
        if (problem) return { error: `${field.label}: ${problem}` }
        if (raw) payload[field.key] = raw
        break
      }
    }
  }
  return { payload }
}
