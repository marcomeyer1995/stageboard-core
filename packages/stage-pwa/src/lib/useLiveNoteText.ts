import { useTranslation } from 'react-i18next'
import type { LiveNote } from './stageLive'

/** One finding of the stage map's live layer (docs/31 §9) in words - shared by "Prüfen" and the System status. */
export function useLiveNoteText(): (note: LiveNote) => string {
  const { t, i18n } = useTranslation(['hardware', 'devices'])
  return (n) =>
    n.key === 'vitals'
      ? t(`devices:vitals.issue.${n.issue!}`)
      : t(`hardware:live.${n.key}`, { name: n.name ?? '', pct: n.pct ?? 0, ms: (n.ms ?? 0).toLocaleString(i18n.language, { maximumFractionDigits: 1 }), sources: (n.sources ?? []).map((s) => t(`hardware:live.source.${s}`)).join(', ') })
}
