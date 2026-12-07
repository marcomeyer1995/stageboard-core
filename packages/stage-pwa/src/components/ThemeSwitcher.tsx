import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { builtInLook, isThemeId, lookOf, type OwnDesign } from '../lib/ownDesigns'
import { randomId } from '../lib/id'
import { useOwnDesignsStore } from '../store/useOwnDesignsStore'
import { THEMES, currentBase, ownSelection, useThemeStore } from '../store/useThemeStore'
import { DesignEditorDialog } from './DesignEditorDialog'
import { INPUT_FREE } from './ui/styles'
import { AddRow, Button, Segmented } from './ui'

/**
 * The design this device shows (#1077, docs/15 §8): one dropdown with the built-in designs and the band's own. A new design is made,
 * and an own one changed, in the design editor behind "Neues Design…" / "Bearbeiten…" - the page itself stays plain
 * (Marco, 2026-12-07). The light/dark choice only makes sense for the built-in Klassisch (the other four are dark-only stage looks,
 * an own design says its brightness itself), so it disappears rather than sitting there inert.
 */
export function ThemeSwitcher() {
  const { t } = useTranslation('system')
  const selection = useThemeStore((state) => state.selection)
  const own = useThemeStore((state) => state.own)
  const lightDark = useThemeStore((state) => state.lightDark)
  const base = useThemeStore(currentBase)
  const toggleLightDark = useThemeStore((state) => state.toggleLightDark)
  const designs = useOwnDesignsStore((state) => state.designs)
  const [editing, setEditing] = useState<{ design: OwnDesign; isNew: boolean } | null>(null)

  const choose = (value: string) => {
    if (isThemeId(value)) {
      useThemeStore.getState().selectBuiltIn(value)
      return
    }
    const design = designs.find((d) => ownSelection(d.id) === value)
    if (design) useThemeStore.getState().selectOwn(design)
  }
  // The chosen own design is listed even before the band's designs are read (the device drew it from its copy).
  const ownListed = own && !designs.some((d) => d.id === own.id) ? [own, ...designs] : designs
  const startNew = () => {
    const now = useThemeStore.getState()
    // A copy of the built-in Klassisch in its light mode is light itself - an own design says its brightness on every device.
    const from = now.own ?? { ...builtInLook(base), background: base === 'default' && now.lightDark === 'light' ? ('light' as const) : null }
    setEditing({ design: { id: randomId(), name: '', ...lookOf(from) }, isNew: true })
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <select
          value={selection}
          onChange={(e) => choose(e.target.value)}
          aria-label={t('theme.design')}
          title={t('theme.design')}
          className={`min-h-form flex-1 min-w-0 px-3 text-base ${INPUT_FREE}`}
        >
          <optgroup label={t('designs.builtIn')}>
            {THEMES.map((theme) => (
              <option key={theme.id} value={theme.id}>
                {theme.id === 'default' ? t('theme.default') : theme.label}
              </option>
            ))}
          </optgroup>
          {ownListed.length > 0 && (
            <optgroup label={t('designs.own')}>
              {ownListed.map((design) => (
                <option key={design.id} value={ownSelection(design.id)}>
                  {design.name}
                </option>
              ))}
            </optgroup>
          )}
        </select>
        {!own && base === 'default' && (
          <div className="w-44 flex-shrink-0">
            <Segmented
              label={t('theme.lightDark')}
              value={lightDark}
              onChange={(next) => next !== lightDark && toggleLightDark()}
              options={[
                { value: 'dark', label: t('theme.dark') },
                { value: 'light', label: t('theme.light') },
              ]}
            />
          </div>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        {own && (
          <Button icon="edit" onClick={() => setEditing({ design: own, isNew: false })}>
            {t('designs.edit')}
          </Button>
        )}
        <AddRow inline label={t('designs.new')} onClick={startNew} />
      </div>
      {editing && <DesignEditorDialog initial={editing.design} isNew={editing.isNew} onClose={() => setEditing(null)} />}
    </div>
  )
}
