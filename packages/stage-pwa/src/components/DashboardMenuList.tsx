import { useEffect, useState } from 'react'
import { DndContext, PointerSensor, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core'
import { arrayMove, SortableContext, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import type { Dashboard } from 'shared-types'
import { canEditDashboard } from '../lib/dashboardLayout'
import { useActiveProfile } from '../lib/useActiveProfile'
import { useModeDashboards } from '../lib/useModeDashboards'
import { useActiveDashboardStore } from '../store/useActiveDashboardStore'
import { useDashboardMenuStore } from '../store/useDashboardMenuStore'
import { useDashboardsStore } from '../store/useDashboardsStore'
import { useDialogStore } from '../store/useDialogStore'
import { useEditModeStore } from '../store/useEditModeStore'
import { useWorkspaceStore } from '../store/useWorkspaceStore'
import { Icon } from './Icon'
import { ActionMenuDialog, AddRow, Button } from './ui'
import { CONTROL, DISABLED, FOCUS, HOVER, SELECTED } from './ui/styles'
import { useTranslation } from 'react-i18next'

/**
 * The dashboards in the main menu (Marco's dashboard editing redesign, replacing "Dashboards
 * verwalten" and the separate "Bearbeiten" lock):
 * - tap an entry: switch to it - that's all the list does normally;
 * - "Bearbeiten" (Marco, 2026-10-07: everything that changes the list behind one barrier,
 *   replacing hold-until-filled and a separate pen button per row): each row then shows a drag
 *   handle (reorder), an eye (hide) - both per device, every musician arranges their own menu -
 *   and a pen that opens it in edit mode; a template a musician can't change (#16) shows a lock
 *   and its pen offers an own copy instead; "Neues Dashboard" appears below.
 */
export function DashboardMenuList({ onSelect, onEdit }: { onSelect: (id: string) => void; onEdit: () => void }) {
  const { t } = useTranslation('dashboard')
  const { candidates, listed, hidden, active } = useModeDashboards()
  const workspaceId = useWorkspaceStore((state) => state.activeWorkspaceId)
  const setOrder = useDashboardMenuStore((state) => state.setOrder)
  const setHidden = useDashboardMenuStore((state) => state.setHidden)
  const create = useDashboardsStore((state) => state.create)
  const duplicate = useDashboardsStore((state) => state.duplicate)
  const setActive = useActiveDashboardStore((state) => state.setActive)
  const setEditing = useEditModeStore((state) => state.setEditing)
  const promptText = useDialogStore((state) => state.promptText)
  const confirm = useDialogStore((state) => state.confirm)
  const alert = useDialogStore((state) => state.alert)
  const profile = useActiveProfile()
  const roles = profile?.stageRoles ?? []
  // Back from editing a dashboard that was opened here: the list comes back in "Bearbeiten".
  const [arranging, setArranging] = useState(() => useEditModeStore.getState().reopenMenuEditing)
  const consumeReopenMenu = useEditModeStore((state) => state.consumeReopenMenu)
  useEffect(() => consumeReopenMenu(), [consumeReopenMenu])
  const [templateChoice, setTemplateChoice] = useState<Dashboard | null>(null)
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }))

  function openForEditing(id: string) {
    setActive(workspaceId, id)
    setEditing(true, { fromMenu: true })
    onEdit()
  }

  async function edit(dashboard: Dashboard) {
    if (canEditDashboard(dashboard, roles)) {
      // An admin on a template chooses: change it for the whole band, or an own private copy
      // (Marco, 2026-10-08) - asked at the pen, so the list gets no extra button.
      if (dashboard.isReadOnly) setTemplateChoice(dashboard)
      else openForEditing(dashboard.id)
      return
    }
    // A template (#16): the musician's own copy instead.
    if (!profile) return void editOwnCopy(dashboard) // says why there is no copy
    const ok = await confirm(t('templateAsk', { name: dashboard.name }), {
      title: t('template'),
      confirmLabel: t('editOwnCopy'),
    })
    if (ok) await editOwnCopy(dashboard)
  }

  /** A private copy of a template for this profile, opened for editing. */
  async function editOwnCopy(dashboard: Dashboard) {
    // Without a profile there is nobody to own the copy - say so instead of doing nothing (#422 review).
    if (!profile) {
      void alert(t('templateNoProfile', { name: dashboard.name }))
      return
    }
    const copy = await duplicate(dashboard.id, t('copyName', { name: dashboard.name }), profile.id)
    if (copy) openForEditing(copy.id)
  }

  async function createNew() {
    const name = (await promptText(t('newDashboard'), { label: t('name'), submitLabel: t('create') }))?.trim()
    if (!name) return
    // Private to whoever creates it - shared later via ⋯ in the edit bar.
    const created = await create(name, profile ? { ownerProfileId: profile.id, visibility: 'private' } : undefined)
    openForEditing(created.id)
  }

  function onDragEnd(event: DragEndEvent) {
    const from = listed.findIndex((d) => d.id === event.active.id)
    const to = listed.findIndex((d) => d.id === event.over?.id)
    if (from < 0 || to < 0 || from === to) return
    setOrder(
      workspaceId,
      arrayMove(listed, from, to).map((d) => d.id),
    )
  }

  return (
    // gap-2 and a bit more before "+ Neues Dashboard": rows ran into each other (Marco, #1149).
    <div className="flex flex-col gap-2">
      {arranging ? (
        <DndContext sensors={sensors} onDragEnd={onDragEnd}>
          <SortableContext items={listed.map((d) => d.id)} strategy={verticalListSortingStrategy}>
            <ul className="flex flex-col gap-2" aria-label={t('editList')}>
              {listed.map((dashboard) => (
                <ArrangeRow
                  key={dashboard.id}
                  dashboard={dashboard}
                  active={dashboard.id === active?.id}
                  locked={!canEditDashboard(dashboard, roles)}
                  onEdit={() => void edit(dashboard)}
                  hidden={hidden.includes(dashboard.id)}
                  // The last shown one can't be hidden - the menu would be empty.
                  canHide={!hidden.includes(dashboard.id) && candidates.length > 1}
                  onToggleHidden={(hide) => setHidden(workspaceId, dashboard.id, hide)}
                />
              ))}
            </ul>
          </SortableContext>
        </DndContext>
      ) : (
        candidates.map((dashboard) => (
          <DashboardEntry
            key={dashboard.id}
            dashboard={dashboard}
            active={dashboard.id === active?.id}
            locked={!canEditDashboard(dashboard, roles)}
            onSelect={() => onSelect(dashboard.id)}
          />
        ))
      )}
      {/* Everything that changes the list sits behind one "Bearbeiten" (Marco, 2026-10-07):
          normally the list only switches. "Bearbeiten beenden", not "Fertig" - "Fertig" is the
          menu's own way out (docs/15 D6). */}
      {arranging && (
        <div className="mt-2">
          <AddRow label={t('newDashboard')} onClick={() => void createNew()} />
        </div>
      )}
      <Button size="stage" icon={arranging ? undefined : 'edit'} variant={arranging ? 'primary' : 'secondary'} aria-pressed={arranging} fullWidth onClick={() => setArranging(!arranging)} className="mt-1">
        {arranging ? t('stopEditing') : t('edit')}
      </Button>
      {arranging && <p className="text-sm text-ink-faint">{t('arrangeHint')}</p>}
      {templateChoice && (
        <ActionMenuDialog
          title={t('isTemplate', { name: templateChoice.name })}
          onClose={() => setTemplateChoice(null)}
          actions={[
            { icon: 'edit', label: t('editTemplate'), onClick: () => openForEditing(templateChoice.id) },
            { icon: 'ownCopy', label: t('editOwnCopy'), onClick: () => void editOwnCopy(templateChoice) },
          ]}
        />
      )}
    </div>
  )
}

/** One dashboard in the menu: a tap switches to it - editing sits behind "Bearbeiten". */
function DashboardEntry({ dashboard, active, locked, onSelect }: { dashboard: Dashboard; active: boolean; locked: boolean; onSelect: () => void }) {
  const { t } = useTranslation('dashboard')
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-current={active ? 'true' : undefined}
      className={`flex h-stage min-w-0 items-center gap-2 px-4 text-left text-lg ${CONTROL} ${FOCUS} ${active ? SELECTED : `bg-control text-ink-soft ${HOVER}`}`}
    >
      <span className="truncate">{dashboard.name}</span>
      {locked && <Icon name="locked" size="1.1rem" label={t('template')} />}
    </button>
  )
}

/** "Bearbeiten": drag handle, name, eye (hide on this device), pen (open it in edit mode). The
 * dashboard on screen stays yellow here too, so it's clear which pen edits it (Marco, 2026-10-16). */
function ArrangeRow({
  dashboard,
  active,
  locked,
  hidden,
  canHide,
  onToggleHidden,
  onEdit,
}: {
  dashboard: Dashboard
  active: boolean
  locked: boolean
  hidden: boolean
  canHide: boolean
  onToggleHidden: (hide: boolean) => void
  onEdit: () => void
}) {
  const { t } = useTranslation('dashboard')
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: dashboard.id })
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      aria-current={active ? 'true' : undefined}
      className={`flex h-stage items-center gap-2 pr-1 text-lg ${CONTROL} ${active ? SELECTED : 'bg-control'} ${isDragging ? 'opacity-50' : ''}`}
    >
      <button
        type="button"
        {...listeners}
        {...attributes}
        style={{ touchAction: 'none' }}
        className={`flex h-stage w-stage flex-shrink-0 cursor-grab items-center justify-center active:cursor-grabbing ${active ? '' : 'text-ink-faint'}`}
        aria-label={t('drag', { name: dashboard.name })}
      >
        ⠿
      </button>
      <span className={`flex min-w-0 flex-1 items-center gap-2 ${hidden ? `line-through ${active ? '' : 'text-ink-faint'}` : active ? '' : 'text-ink-soft'}`}>
        <span className="truncate">{dashboard.name}</span>
        {locked && <Icon name="locked" size="1.1rem" label={t('template')} />}
      </span>
      <button
        type="button"
        aria-pressed={!hidden}
        disabled={!hidden && !canHide}
        onClick={() => onToggleHidden(!hidden)}
        aria-label={hidden ? t('show', { name: dashboard.name }) : t('hide', { name: dashboard.name })}
        className={`flex h-form w-form flex-shrink-0 items-center justify-center ${active ? '' : 'text-ink-soft'} ${CONTROL} ${FOCUS} ${HOVER} ${DISABLED}`}
      >
        <Icon name={hidden ? 'eyeOff' : 'eye'} size="1.3rem" />
      </button>
      <button
        type="button"
        onClick={onEdit}
        aria-label={t('editNamed', { name: dashboard.name })}
        className={`flex h-form w-form flex-shrink-0 items-center justify-center ${active ? '' : 'text-ink-soft'} ${CONTROL} ${FOCUS} ${HOVER}`}
      >
        <Icon name="edit" size="1.3rem" />
      </button>
    </li>
  )
}
