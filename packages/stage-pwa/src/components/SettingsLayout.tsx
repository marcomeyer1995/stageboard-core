import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { InfoHint } from './ui'

/*
 * The building blocks of every System tab (Marco 2026-12-08: one structure for all tabs): a Page with
 * its title, Groups (cards) on it, Sections (labelled settings) in them. Own file so any settings
 * component can use them without importing SystemSettings (which imports half the settings).
 */

/**
 * One visibly separate group (#371: the flat list of seven same-looking sections was "chaotic,
 * hard to find the right clusters"). A card with a real heading and one sentence of purpose;
 * `shared` marks the group whose settings affect every device of the band, set apart in colour.
 */
export function Group({
  title,
  info,
  shared = false,
  children,
}: {
  title: string
  info?: string
  shared?: boolean
  children: ReactNode
}) {
  const { t } = useTranslation('system')
  return (
    <section
      aria-label={title}
      className={`flex flex-col gap-4 rounded-container border bg-surface p-4 shadow-sb ${shared ? 'border-warn/60' : 'border-line'}`}
    >
      {/* What the card is for sits behind ⓘ (docs/15 D12, #625) - read once, then only in the way. */}
      <header className="flex min-w-0 items-center gap-1">
        <h3 className="min-w-0 text-lg font-bold text-ink">{title}</h3>
        {info && <InfoHint text={info} label={t('explain', { title })} />}
      </header>
      {children}
    </section>
  )
}

/** A labelled setting inside a group; `info` is its explanation behind ⓘ (docs/15 D12). */
export function Section({ title, info, children }: { title: string; info?: string; children: ReactNode }) {
  const { t } = useTranslation('system')
  return (
    <section aria-label={title} className="flex flex-col gap-2 border-t border-line pt-3 first-of-type:border-t-0 first-of-type:pt-0">
      <div className="flex min-w-0 items-center gap-1">
        <p className="min-w-0 text-sm font-semibold uppercase tracking-wide text-ink-soft">{title}</p>
        {info && <InfoHint text={info} label={t('explain', { title })} />}
      </div>
      {children}
    </section>
  )
}

/** One System tab's page: its title, one sentence of what it covers, its groups. `wide` for a page whose content needs the whole width (the stage map). A readable column, centred: the space beside it is left free on purpose (Marco 2026-12-08: free space is centred, never stuck to one side). */
export function Page({ title, info, wide = false, children }: { title: string; info: string; wide?: boolean; children: ReactNode }) {
  const { t } = useTranslation('system')
  return (
    <div className={`mx-auto flex w-full flex-col gap-4 p-4 ${wide ? '' : 'max-w-3xl'}`}>
      <header className="flex min-w-0 items-center gap-1">
        <h1 className="min-w-0 text-2xl font-bold text-ink">{title}</h1>
        <InfoHint text={info} label={t('explain', { title })} />
      </header>
      {children}
    </div>
  )
}
