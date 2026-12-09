import i18n from '../i18n'
import { useCallback, useEffect, useMemo, useRef } from 'react'
import {
  ResponsiveGridLayout,
  type Compactor,
  type Layout,
  type LayoutItem as RglLayoutItem,
} from 'react-grid-layout'
import type { Breakpoint, Dashboard as DashboardDoc, LayoutItem } from 'shared-types'
import { capabilityStatusFor } from '../lib/capabilities'
import { canEditDashboard } from '../lib/dashboardLayout'
import {
  belowMinimumItems,
  BREAKPOINT_CANVAS,
  breakpointFor,
  columnWidth,
  GRID_COLUMNS,
  GRID_ROWS,
  gridMetrics,
  displayLayout,
  normalizeLayout,
  type MinSize,
  pixelMinimum,
  resolveInteraction,
  withWidgetRemoved,
} from '../lib/dashboardLayout'
import { fmtItems, gridLog } from '../lib/gridDebug'
import { useCapabilities } from '../lib/useCapabilities'
import { useElementSize } from '../lib/useElementSize'
import { useKeyboardSteadyHeight } from '../lib/useKeyboardSteadyHeight'
import { useEditBarSlot } from '../lib/useEditBarSlot'
import { createPortal } from 'react-dom'
import { useModeDashboards } from '../lib/useModeDashboards'
import { useDashboardsStore } from '../store/useDashboardsStore'
import { useAppModeStore } from '../store/useAppModeStore'
import { useEditModeStore } from '../store/useEditModeStore'
import { WIDGET_REGISTRY } from '../widgets/registry'
import { DashboardEditBar } from './DashboardEditBar'
import { WidgetFrame } from './WidgetFrame'
import { useActiveProfile } from '../lib/useActiveProfile'
import { Button } from './ui'
import { DashboardWidgetTypes } from '../lib/dashboardWidgets'
import { useWidgetText } from '../lib/widgetText'
import { useTranslation } from 'react-i18next'

/** docs/07 section 3: phone, tablet portrait, tablet landscape, stage monitor. */
const BREAKPOINT_WIDTHS: Record<Breakpoint, number> = { xl: 1600, lg: 1024, md: 640, sm: 0 }
const COLS: Record<Breakpoint, number> = {
  xl: GRID_COLUMNS,
  lg: GRID_COLUMNS,
  md: GRID_COLUMNS,
  sm: GRID_COLUMNS,
}

/** Cell size in CSS px a breakpoint's layout is judged at: the real grid for the breakpoint on
 * screen, the breakpoint's nominal canvas for the others (only the current one is rendered). */
interface CellSize {
  colWidth: number
  rowHeight: number
}

/** Each widget instance's minimum size from the *current* registry entry (see layoutFor), raised
 * to a usable pixel size for the given cell size (#369 - see pixelMinimum). */
function minSizeFor(dashboard: DashboardDoc, cell?: CellSize): (instanceId: string) => MinSize | undefined {
  return (instanceId) => {
    const widget = dashboard.widgets.find((w) => w.i === instanceId)
    const bounds = widget ? WIDGET_REGISTRY[widget.type]?.defaultLayout : undefined
    if (!bounds) return undefined
    const min = { minW: bounds.minW, minH: bounds.minH, w: bounds.w, h: bounds.h, maxW: bounds.maxW, maxH: bounds.maxH }
    return cell ? pixelMinimum(min, cell.colWidth, cell.rowHeight) : min
  }
}

/** Human name of a breakpoint for the edit-mode banner. */
const BREAKPOINT_LABEL = (breakpoint: Breakpoint): string => i18n.t(`dashboard:bp.${breakpoint}`)

function layoutFor(dashboard: DashboardDoc, breakpoint: Breakpoint, items?: LayoutItem[]): LayoutItem[] {
  // Clamped on read, not only on write: a dashboard stored before the grid had bounds - or
  // whose widget's min/max changed since it was placed - must become usable again
  // immediately, without the user first having to fix it. So min/max come from the
  // *current* WIDGET_REGISTRY entry, not whatever happened to be persisted at placement
  // time (#22) - a widget instance's own x/y/w/h stay as placed, only its bounds refresh.
  const withBounds = (items ?? dashboard.layouts[breakpoint] ?? []).map((item) => {
    const widget = dashboard.widgets.find((w) => w.i === item.i)
    const bounds = widget ? WIDGET_REGISTRY[widget.type]?.defaultLayout : undefined
    if (!bounds) return item
    return {
      ...item,
      ...(bounds.minW === undefined ? {} : { minW: bounds.minW }),
      ...(bounds.minH === undefined ? {} : { minH: bounds.minH }),
      ...(bounds.maxW === undefined ? {} : { maxW: bounds.maxW }),
      ...(bounds.maxH === undefined ? {} : { maxH: bounds.maxH }),
    }
  })
  return normalizeLayout(withBounds)
}

// Only our own LayoutItem fields, not react-grid-layout's interaction bookkeeping (moved,
// static, ...) - that's meaningless once persisted and just noise the next read carries.
function toItems(layout: Layout): LayoutItem[] {
  return layout.map(({ i, x, y, w, h, minW, minH, maxW, maxH }) => ({
    i,
    x,
    y,
    w,
    h,
    ...(minW === undefined ? {} : { minW }),
    ...(minH === undefined ? {} : { minH }),
    ...(maxW === undefined ? {} : { maxW }),
    ...(maxH === undefined ? {} : { maxH }),
  }))
}

export function Dashboard() {
  const { t } = useTranslation('dashboard')
  const widgetText = useWidgetText()
  const loaded = useDashboardsStore((state) => state.loaded)
  const resetNonce = useDashboardsStore((state) => state.resetNonce)
  const setLayout = useDashboardsStore((state) => state.setLayout)
  const save = useDashboardsStore((state) => state.save)
  const updateWidget = useDashboardsStore((state) => state.updateWidget)
  const isEditing = useEditModeStore((state) => state.isEditing)
  const mode = useAppModeStore((state) => state.mode)
  const capabilities = useCapabilities()
  const editBarSlot = useEditBarSlot(isEditing)
  // Private Stations and dashboards not offered in the current session mode are filtered out
  // before anything picks an active dashboard, so a device never lands on one it has no
  // business showing. A remembered dashboard that was deleted, turned private or taken out of
  // this mode since falls back the same way (useModeDashboards / resolveActiveDashboard).
  const { active } = useModeDashboards()
  // Another dashboard can hide the status bar, edit mode swaps it for the edit bar: both change
  // the grid's height in the same render, so it is measured again right then (Marco, 2026-10-17).
  const [containerRef, { width, height: measuredHeight }] = useElementSize(`${active?.id}:${active?.statusBar !== false}:${isEditing}`)
  // The on-screen keyboard (e.g. "Neues Dashboard" name) never squeezes the widgets.
  const height = useKeyboardSteadyHeight(width, measuredHeight)
  // Real measurement or nothing: react-grid-layout's own bundled width hook starts every
  // mount with a hard-coded 1280px guess and only corrects a frame later, which on a real
  // device (rarely 1280px wide) put every widget at whatever position that guess implied
  // until the correction landed - "off-screen right after load, fixed by anything that
  // remounts the grid". useElementSize has no guess to fall back on: width starts at 0,
  // and the grid below waits for a real one.
  const mounted = width > 0 && height > 0
  // Derived, not stored: onBreakpointChange only fires on a change, which would leave a
  // portrait tablet writing its edits into the landscape layout.
  const breakpoint = breakpointFor(width)
  const metrics = gridMetrics(height)
  // Diagnostic for "widgets jumping/resizing" reports that aren't from a drag/resize gesture
  // (those are already covered by captureBaseline/stopInteraction above) - rowHeight is a
  // direct function of the measured container height (gridMetrics), so anything that jitters
  // that height (mobile browser chrome hiding/showing its address bar as the page is touched,
  // on-screen keyboard, orientation flapping) reflows every widget in lockstep. Logged here,
  // not in useElementSize itself, since only Dashboard's *consequence* of a size change
  // (rowHeight, breakpoint) is the question - the raw ResizeObserver firing isn't.
  const lastLoggedMetrics = useRef<{ width: number; height: number; rowHeight: number } | null>(null)
  useEffect(() => {
    const prev = lastLoggedMetrics.current
    if (prev && prev.width === width && prev.height === height && prev.rowHeight === metrics.rowHeight) return
    gridLog(
      `size ${width}x${height} -> rowHeight=${metrics.rowHeight} breakpoint=${breakpoint}`,
      prev ? `(was ${prev.width}x${prev.height} rowHeight=${prev.rowHeight})` : '(initial)',
    )
    lastLoggedMetrics.current = { width, height, rowHeight: metrics.rowHeight }
  }, [width, height, metrics.rowHeight, breakpoint])
  // The layout as it stood right before the current drag/resize, plus which widget that
  // interaction belongs to - resolveInteraction needs both to tell "genuinely still in the
  // way" apart from "just passed over a moment ago", live as the interaction happens. null
  // outside of an active interaction, so the rubber-band effect below is a no-op then.
  const interactionBaseline = useRef<{ layout: LayoutItem[]; activeId: string } | null>(null)
  // The previous frame's resolveInteraction output, fed back in as the next frame's
  // hysteresis anchor (see resolveInteraction's own doc comment) - reset whenever a fresh
  // interaction begins so nothing sticks across separate gestures.
  const previousResolved = useRef<LayoutItem[] | null>(null)
  const captureBaseline = (layout: Layout, item: RglLayoutItem | null) => {
    if (item) {
      interactionBaseline.current = { layout: toItems(layout), activeId: item.i }
      previousResolved.current = null
      gridLog(`interaction start active=${item.i}`, fmtItems(toItems(layout)))
    }
  }
  // Persisting from onDragStop/onResizeStop themselves, not from the grid's general
  // onLayoutChange - that fires for ANY layout-prop change, including ones this component
  // caused itself (e.g. Zurücksetzen rewriting the active dashboard while still in edit
  // mode). Writing those back too created a loop: our own write became a database change,
  // which updated the layouts prop, which the grid dutifully "changed" again, which got
  // written back again - editing had to stop or the dashboard had to switch to break it.
  // onDragStop/onResizeStop only fire once, at the true end of an actual gesture.
  const stopInteraction = (layout: Layout) => {
    gridLog('interaction stop, persisting', fmtItems(toItems(layout)))
    interactionBaseline.current = null
    previousResolved.current = null
    if (active) void setLayout(active.id, breakpoint, toItems(layout))
  }
  // react-grid-layout pushes other widgets out of the active one's way as it passes over
  // them, then calls compact() on every single drag/resize frame to settle the result -
  // normally that also closes any deliberate gap the moment a drag starts, which is why
  // Dashboard used noCompactor before. This compactor instead behaves like noCompactor
  // (identity) whenever there is no active interaction, and while one is running, restores
  // every widget but the active one to its pre-interaction spot - live, not just once the
  // drag ends - so a displaced widget snaps back the moment it's no longer in the way,
  // like it's on a rubber band anchored to where it started.
  const compactor = useMemo<Compactor>(
    () => ({
      // Not null: react-grid-layout's own onDrag/onResize call its built-in moveElement
      // BEFORE compact() below ever runs, and type: null specifically opts moveElement's
      // collision handling into a "swap" - it silently relocates the ACTIVE item itself
      // (not just the widget it collided with) based on whatever the *previous* frame's
      // compact() output looked like. Since that output is our own rubber-band result,
      // this closed a feedback loop: our compaction fed react-grid-layout's own collision
      // engine, which fed back a different active-item position next frame, which changed
      // what our compaction saw next - visible as the dragged widget's row flickering
      // between two values many times a second near a large neighbor. 'wrap' is the one
      // other CompactType react-grid-layout ships that hits none of moveElement's
      // vertical/horizontal/null branches, so that pre-pass becomes a no-op and collision
      // resolution is entirely ours, as intended.
      type: 'wrap',
      allowOverlap: false,
      compact(layout) {
        const baseline = interactionBaseline.current
        // A true identity return, not [...layout]: react-grid-layout's internal effects key
        // off this output by reference to decide whether the layout "changed". A fresh array
        // here - even with byte-identical contents - looked like a change every time, which
        // fed back into the same effect and called compact() again forever. Found live,
        // 2026-09-13: adding a widget triggered one genuine layout recompute, and this
        // reference instability turned that single, real change into a self-sustaining loop
        // (confirmed via direct instrumentation: compact() firing >8000 times/sec with zero
        // user interaction), visible as constantly flickering/jumping widgets.
        if (!baseline) return layout
        const resolvedItems = resolveInteraction(
          baseline.layout,
          baseline.activeId,
          toItems(layout),
          previousResolved.current,
        )
        previousResolved.current = resolvedItems
        const resolved = new Map(resolvedItems.map((item) => [item.i, item]))
        return layout.map((item) => {
          const r = resolved.get(item.i)
          return r ? { ...item, x: r.x, y: r.y, w: r.w, h: r.h } : item
        })
      },
    }),
    [],
  )

  // A read-only template (#16) can't be edited by non-admins - also not by switching to it via
  // the edit bar's dashboard menu while edit mode is already on (the bypass the issue names).
  const roles = useActiveProfile()?.stageRoles ?? []
  const editable = !active || canEditDashboard(active, roles)
  const leaveEditing = useEditModeStore((state) => state.setEditing)
  useEffect(() => {
    if (isEditing && !editable) leaveEditing(false)
  }, [isEditing, editable, leaveEditing])

  // A baseline belongs to one specific dashboard's widgets and must never outlive it - e.g.
  // switching away mid-drag, or the active dashboard being rewritten out from under the grid
  // (Zurücksetzen re-creates it with the same default widget ids), would otherwise leave a
  // stale baseline that the compactor below keeps trying to enforce against data it no
  // longer describes.
  useEffect(() => {
    interactionBaseline.current = null
    previousResolved.current = null
  }, [active?.id])

  // Outside edit mode a breakpoint whose stored layout squeezes widgets below their minimum
  // (nobody arranged it - e.g. a portrait dashboard on a tablet turned to landscape) shows a
  // layout derived from an arranged breakpoint instead. Never persisted: only drag/resize in
  // edit mode writes layouts, and edit mode shows the stored layout plus a banner to adopt it.
  // Real cell size of the grid on screen; other breakpoints are judged at their nominal canvas.
  // Keyed on the numbers, not the `metrics` object: that is a new object on every render, and
  // the layouts below depend on this - react-grid-layout then got a "new" layout several times a
  // second and its collision handling moved the widgets around without end (phone, 2026-10-05).
  const { rowHeight: cellRowHeight, margin: cellMargin, padding: cellPadding } = metrics
  const cellFor = useCallback(
    (name: Breakpoint): CellSize => {
      if (name === breakpoint && width > 0) {
        return { colWidth: columnWidth(width, { margin: cellMargin, padding: cellPadding }), rowHeight: cellRowHeight }
      }
      const canvas = BREAKPOINT_CANVAS[name]
      const nominal = gridMetrics(canvas.h)
      return { colWidth: columnWidth(canvas.w, nominal), rowHeight: nominal.rowHeight }
    },
    [breakpoint, width, cellRowHeight, cellMargin, cellPadding],
  )
  const layouts = useMemo(() => {
    if (!active) return {}
    return Object.fromEntries(
      (Object.keys(BREAKPOINT_WIDTHS) as Breakpoint[]).map((name) => [
        name,
        isEditing
          ? layoutFor(active, name)
          : layoutFor(active, name, displayLayout(active.layouts, name, minSizeFor(active, cellFor(name))).items),
      ]),
    )
  }, [active, isEditing, cellFor])
  const current = useMemo(
    () => (active ? displayLayout(active.layouts, breakpoint, minSizeFor(active, cellFor(breakpoint))) : null),
    [active, breakpoint, cellFor],
  )
  const typesKey = active?.widgets.map((widget) => widget.type).join(',') ?? ''
  const widgetTypes = useMemo(() => new Set(typesKey.split(',').filter(Boolean)), [typesKey])
  // Identifies the arrangement on screen, for the grid's remount key below.
  const shownSignature = useMemo(() => {
    const items = isEditing && active ? normalizeLayout(active.layouts[breakpoint] ?? []) : (current?.items ?? [])
    return items.map((item) => `${item.i}.${item.x}.${item.y}.${item.w}.${item.h}`).join('|')
  }, [active, breakpoint, current, isEditing])
  // Outlined in edit mode: widgets smaller than their minimum in the grid being edited.
  const tooSmall = useMemo(
    () =>
      new Set(
        active && isEditing
          ? belowMinimumItems(normalizeLayout(active.layouts[breakpoint] ?? []), minSizeFor(active, cellFor(breakpoint))).map((item) => item.i)
          : [],
      ),
    [active, breakpoint, isEditing, cellFor],
  )

  if (!loaded) {
    return <div className="flex h-full items-center justify-center text-ink-faint">{t('loading')}</div>
  }
  if (!active) {
    return (
      <div className="flex h-full items-center justify-center text-ink-faint">
        {t('none')}
      </div>
    )
  }

  function removeWidget(instanceId: string) {
    if (!active) return
    void save(withWidgetRemoved(active, instanceId))
  }

  function updateConfig(instanceId: string, config: Record<string, unknown>) {
    if (!active) return
    void updateWidget(active.id, instanceId, (widget) => ({ ...widget, config }))
  }

  function toggleFrameless(instanceId: string) {
    if (!active) return
    void updateWidget(active.id, instanceId, (widget) => ({ ...widget, frameless: !widget.frameless }))
  }

  function toggleHidden(instanceId: string, partId: string) {
    if (!active) return
    void updateWidget(active.id, instanceId, (widget) => {
      const hidden = widget.hidden ?? []
      const next = hidden.includes(partId) ? hidden.filter((id) => id !== partId) : [...hidden, partId]
      return { ...widget, hidden: next.length > 0 ? next : undefined }
    })
  }

  function toggleCompact(instanceId: string) {
    if (!active) return
    void updateWidget(active.id, instanceId, (widget) => ({ ...widget, compact: widget.compact ? undefined : true }))
  }

  return (
    <div className="flex h-full flex-col sb-app-bg">
      {/* In the status bar's place (App renders the slot), not above the grid: the grid keeps
          exactly its show-mode area, so edit mode shows every widget at its true size without
          scrolling (#370, Marco's choice A). */}
      {isEditing && editBarSlot && createPortal(<DashboardEditBar dashboard={active} breakpoint={breakpoint} capabilities={capabilities} />, editBarSlot)}
      {isEditing && current && current.squeezed > 0 && (
        // Floating over the bottom edge, not above the grid: edit mode shows widgets at their
        // true size (#370), so nothing may take height away from the grid.
        <div className="absolute inset-x-3 bottom-3 z-bars flex flex-wrap items-center gap-3 rounded-container border border-line bg-surface px-3 py-2 shadow-sb">
          <span className="text-warn">
            {t('squeezed', {
              bp: BREAKPOINT_LABEL(breakpoint),
              count: current.squeezed,
              shown: current.source === 'derived' ? t('shown.derived') : current.source === 'stacked' ? t('shown.stacked') : t('shown.repaired'),
            })}
          </span>
          {current.source !== 'stored' && (
            <Button variant="primary" size="stage" onClick={() => void save({ ...active, layouts: { ...active.layouts, [breakpoint]: current.items } })}>
              {current.source === 'repaired'
                ? t('fix.repaired')
                : current.source === 'stacked'
                  ? t('fix.stacked')
                  : t('fix.derived', { bp: BREAKPOINT_LABEL(current.derivedFrom ?? 'md') })}
            </Button>
          )}
        </div>
      )}

      {/* Without the status bar the grid stays exactly as on every other dashboard - same rows, same
          distance from the bottom (Marco, 2026-10-17: the dashboard switcher at the bottom changed
          size between dashboards). The bar's place stays empty; ☰ and the nine dots sit in it.
          --sb-status-bar-h = StatusBar and EditBarSlot. */}
      {!isEditing && active.statusBar === false && <div aria-hidden className="h-[var(--sb-status-bar-h)] flex-shrink-0" data-testid="status-bar-space" />}
      {/* Outside edit mode nothing slides into place (sb-grid-still): a new size shows at once. */}
      <div ref={containerRef} className={`min-h-0 flex-1 overflow-hidden ${isEditing ? '' : 'sb-grid-still'}`}>
        {mounted && (
          <DashboardWidgetTypes.Provider value={widgetTypes}>
            <ResponsiveGridLayout
              // A fresh instance per dashboard (and per reset of the active one, via
              // resetNonce), not one instance reconciled in place: react-grid-layout keeps
              // its own internal copy of the layout and resyncs it from props via a
              // useEffect whose dependencies include that same internal copy. Switching
              // dashboards, or Zurücksetzen rewriting the active one, can otherwise land it
              // resyncing against its own now-stale internal state instead of the fresh
              // props for a render or two - which regenerates a slightly different (and
              // still wrong) layout every time, forever, entirely inside the library.
              // Remounting sidesteps that class of bug outright: the initial state a fresh
              // instance computes always comes straight from the current, consistent props.
              //
              // Also keyed on the widget id set (not just active.id/resetNonce): adding a
              // widget (DashboardEditBar's "+ Widget") writes it to *this same* dashboard
              // document, and that write's echo back through the local changes() feed hands
              // Dashboard a fresh `layouts` object for the *same* active.id - previously not
              // a remount at all, just a bare prop change on an already-mounted instance,
              // which is exactly the class of bug above. A remote database pull landing
              // moments after initial load hits the identical shape (found live, 2026-09-15:
              // "widgets jumping and resizing", specifically right after initial load or
              // right after adding a widget - never during otherwise-idle normal use).
              //
              // And on the breakpoint plus the arrangement actually shown (#369): after turning
              // the phone, the library's responsive part kept its pre-rotation layout as internal
              // state and alternated between that and the freshly derived one - widgets jumping
              // back and forth without end (found live, 2026-10-05). A fresh instance per shown
              // arrangement has nothing stale left to fall back to.
              //
              // And on edit mode: leaving it starts a fresh grid, so a drag or resize whose end never
              // arrived (a touch that became a scroll, "Fertig" mid-gesture) can't leave its red
              // placeholder over a widget (found on the Xiaomi, 2026-10-17).
              key={`${active.id}:${resetNonce}:${active.widgets.map((widget) => widget.i).join(',')}:${breakpoint}:${shownSignature}:${isEditing ? 'edit' : 'show'}`}
              width={width}
              layouts={layouts}
              breakpoints={BREAKPOINT_WIDTHS}
              cols={COLS}
              rowHeight={metrics.rowHeight}
              maxRows={GRID_ROWS}
              margin={[metrics.margin, metrics.margin]}
              containerPadding={[metrics.padding, metrics.padding]}
              compactor={compactor}
              // Read-only during the show (docs/07): nothing moves unless the Edit-Lock is
              // open. The handle is the whole widget body (WidgetFrame's root), not a thin
              // strip of it - `cancel` excludes the per-widget action menu, which sits inside
              // that same element, so tapping a button there doesn't also start a drag.
              dragConfig={{ enabled: isEditing, handle: '.widget-drag-handle', cancel: '.widget-menu' }}
              // All eight handles, not just the bottom-right corner: a widget pinned to the
              // bottom or right edge of the grid otherwise has nowhere reachable to grab.
              resizeConfig={{
                enabled: isEditing,
                handles: ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'],
              }}
              onDragStart={captureBaseline}
              onResizeStart={captureBaseline}
              onDragStop={stopInteraction}
              onResizeStop={stopInteraction}
            >
              {active.widgets.map((widget) => {
                const definition = WIDGET_REGISTRY[widget.type]
                if (!definition) {
                  // A widget type that no longer exists (renamed/removed in an app update) -
                  // previously a bare, unstyled <div>: harmless in that it never crashed the
                  // dashboard, but it also had no title bar and no "Entfernen" button, so it
                  // sat there forever with nothing to click. Still wrapped in the normal
                  // WidgetFrame so it's just as removable as any other widget.
                  return (
                    <div key={widget.i}>
                      <WidgetFrame
                        title={t('unknownWidget')}
                        status="missing"
                        isEditing={isEditing}
                        onRemove={() => removeWidget(widget.i)}
                      >
                        <div className="flex h-full items-center justify-center text-center text-sm text-ink-faint">
                          {t('unknownWidgetText', { type: widget.type })}
                        </div>
                      </WidgetFrame>
                    </div>
                  )
                }
                // Solo-Üben-only widgets leave their place empty in Gig (#683); edit mode keeps
                // them so they stay removable.
                if (definition.practiceOnly && mode !== 'practice' && !isEditing) return null
                const status = capabilityStatusFor(definition.requires, capabilities)
                const { Component, ConfigPanel } = definition

                return (
                  <div key={widget.i}>
                    <WidgetFrame
                      title={widgetText.title(definition)}
                      status={status}
                      isEditing={isEditing}
                      tooSmall={tooSmall.has(widget.i)}
                      onRemove={() => removeWidget(widget.i)}
                      frameless={widget.frameless}
                      onToggleFrameless={() => toggleFrameless(widget.i)}
                      compact={widget.compact === true}
                      onToggleCompact={() => toggleCompact(widget.i)}
                      parts={widgetText.parts(definition)}
                      hidden={widget.hidden}
                      onToggleHidden={(partId) => toggleHidden(widget.i, partId)}
                      configPanel={
                        ConfigPanel && (
                          <ConfigPanel
                            config={widget.config}
                            onChange={(next) => updateConfig(widget.i, next)}
                          />
                        )
                      }
                    >
                      <Component config={widget.config} />
                    </WidgetFrame>
                  </div>
                )
              })}
            </ResponsiveGridLayout>
          </DashboardWidgetTypes.Provider>
        )}
      </div>
    </div>
  )
}
