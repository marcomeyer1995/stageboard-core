import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

vi.mock('pouchdb-browser', () => ({
  default: class FakePouchDB {
    changes() {
      return { on: () => undefined, cancel: () => {} }
    }
  },
}))

const { LogicalDeviceRows } = await import('./LogicalDeviceRows')
const { useLogicalDevicesStore } = await import('../store/useLogicalDevicesStore')
const { useDevicesStore } = await import('../store/useDevicesStore')
const { usePluginsStore } = await import('../store/usePluginsStore')
const { useDialogStore } = await import('../store/useDialogStore')
const { useSongVariantsStore } = await import('../store/useSongVariantsStore')
const { useSongsStore } = await import('../store/useSongsStore')
const { useStageMapStore } = await import('../store/useStageMapStore')
const { useMidiControllerRulesStore } = await import('../store/useMidiControllerRulesStore')
const { useDashboardsStore } = await import('../store/useDashboardsStore')
const { useBandSettingsStore } = await import('../store/useBandSettingsStore')

describe('the band\'s devices on the map (#868)', () => {
  it('names the tablet a role runs on, never its internal id', () => {
    const id = '2cf65296-f9df-477d-b737-c878531022e6'
    useDevicesStore.setState({ devices: [{ id, name: 'Xiaomi Redmi Pad', lastSeenAt: 1, firstSeenAt: 1, revoked: false }] })
    useLogicalDevicesStore.setState({
      devices: [
        { id: 'a', name: 'Kemper', capability: 'midi-input', pluginId: null, executionTarget: id },
        { id: 'b', name: 'Licht', capability: 'lighting', pluginId: null, executionTarget: 'gone-0ac79ff5' },
      ],
    } as never)
    render(<LogicalDeviceRows devices={useLogicalDevicesStore.getState().devices} onEdit={() => {}} />)
    expect(screen.getByText(/· Xiaomi Redmi Pad/)).toBeInTheDocument()
    expect(screen.getByText(/unbekanntes Gerät/)).toBeInTheDocument()
    expect(screen.queryByText(new RegExp(id))).not.toBeInTheDocument()
  })

  it('removing the last device of a driver offers to remove the driver too', async () => {
    const remove = vi.fn(async () => {})
    const uninstall = vi.fn(async () => {})
    const confirm = vi.fn().mockResolvedValue(true)
    useDialogStore.setState({ confirm } as never)
    useDevicesStore.setState({ devices: [] })
    usePluginsStore.setState({ installed: [{ id: 'kemper-profiler', name: 'Kemper Profiler', capabilities: ['kemper-control'], transports: [{ kind: 'midi' }], enabled: true }], uninstall } as never)
    useLogicalDevicesStore.setState({ devices: [{ id: 'k', name: 'Marcos Kemper', capability: 'kemper-control', pluginId: 'kemper-profiler', executionTarget: null }], remove } as never)
    render(<LogicalDeviceRows devices={useLogicalDevicesStore.getState().devices} onEdit={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'Menü: Marcos Kemper' }))
    fireEvent.click(screen.getByRole('button', { name: 'Entfernen' }))
    await waitFor(() => expect(uninstall).toHaveBeenCalledWith('kemper-profiler'))
    expect(remove).toHaveBeenCalledWith('k')
    expect(confirm).toHaveBeenLastCalledWith(expect.stringContaining('Kemper Profiler'), expect.anything())
  })

  describe('delete with rewrite (#740 A3a)', () => {
    const kemper = { id: 'k', name: 'Kemper', capability: 'midi-input', pluginId: null, executionTarget: null }
    const kemper2 = { id: 'k2', name: 'Kemper 2', capability: 'midi-input', pluginId: null, executionTarget: null }
    const licht = { id: 'l', name: 'Licht', capability: 'lighting', pluginId: null, executionTarget: null }
    const cue = (id: string, target: string) => ({ id, time: 1, targetLogicalDeviceId: target, type: 'preset', payload: {} })

    function setUp(promptFields: ReturnType<typeof vi.fn>, devices = [kemper, kemper2, licht], confirm: ReturnType<typeof vi.fn> = vi.fn(async () => false)) {
      const remove = vi.fn(async () => {})
      const saveVariant = vi.fn(async () => {})
      const saveSetup = vi.fn(async () => {})
      const saveDevice = vi.fn(async () => {})
      const saveRules = vi.fn(async () => {})
      const saveDashboard = vi.fn(async () => {})
      const saveBand = vi.fn(async () => {})
      useDialogStore.setState({ promptFields, confirm } as never)
      const press = { kind: 'device', targetLogicalDeviceId: 'k', type: 'preset', payload: {} }
      useMidiControllerRulesStore.setState({ docs: [{ id: 'fcb', rules: [{ id: 'r1', trigger: { message: 'note', channel: 1, number: 36 }, behavior: { kind: 'momentary', press, release: { kind: 'none' } } }, { id: 'r2', trigger: { message: 'note', channel: 1, number: 37 }, behavior: { kind: 'momentary', press: { kind: 'show', op: 'next' }, release: { kind: 'none' } } }] }], save: saveRules } as never)
      useDashboardsStore.setState({ dashboards: [{ id: 'd', name: 'Bühne', widgets: [{ i: 'w', type: 'custom-trigger', config: { label: 'Solo', action: { kind: 'latching', on: press, off: press } } }] }], save: saveDashboard } as never)
      useBandSettingsStore.setState({ settings: { id: 'band', rigCheckCues: [{ targetLogicalDeviceId: 'k', type: 'preset', payload: {} }] }, save: saveBand } as never)
      useDevicesStore.setState({ devices: [] })
      usePluginsStore.setState({ installed: [] } as never)
      useSongsStore.setState({ songs: [{ id: 's', title: 'Song A' }] } as never)
      useSongVariantsStore.setState({ variants: [{ id: 'v', songId: 's', label: 'Standard', cues: [cue('a', 'k'), cue('b', 'l'), cue('c', 'k')] }], saveVariant } as never)
      useStageMapStore.setState({ setups: [{ id: 'standard', name: 'Standard', routing: { tab: [{ from: { kind: 'virtual', virtualPortId: 'k' }, to: { kind: 'port', portId: 'usb' } }] } }], ownSetups: [], equipment: [], ownEquipment: [], saveSetup } as never)
      useLogicalDevicesStore.setState({ devices: devices, stored: devices, remove, save: saveDevice } as never)
      const onEdit = vi.fn()
      render(<LogicalDeviceRows devices={[kemper]} onEdit={onEdit} />)
      fireEvent.click(screen.getByRole('button', { name: 'Menü: Kemper' }))
      fireEvent.click(screen.getByRole('button', { name: 'Entfernen' }))
      return { remove, saveVariant, saveSetup, saveDevice, saveRules, saveDashboard, saveBand, onEdit }
    }

    it('a signal in cues is deleted only with a target; afterwards every cue points to it', async () => {
      const promptFields = vi.fn().mockResolvedValue({ way: 'to:k2' })
      const { remove, saveVariant, saveSetup } = setUp(promptFields)
      await waitFor(() => expect(remove).toHaveBeenCalledWith('k'))
      const [, fields] = promptFields.mock.calls[0] as [string, { label: string; options: { value: string }[] }[]]
      // How often and where, and only signals of the same kind to pick.
      expect(fields[0]?.label).toContain('2 Cues in Song A')
      expect(fields[0]?.label).toContain('1 Matrix-Punkt')
      expect(fields[0]?.options.map((o) => o.value)).toEqual(['to:k2', 'new', 'remove'])
      expect(saveVariant).toHaveBeenCalledWith(expect.objectContaining({ cues: [cue('a', 'k2'), cue('b', 'l'), cue('c', 'k2')] }))
      expect(saveSetup).toHaveBeenCalledWith(expect.objectContaining({ routing: { tab: [{ from: { kind: 'virtual', virtualPortId: 'k2' }, to: { kind: 'port', portId: 'usb' } }] } }))
    })

    it('cancelling keeps the signal and every use', async () => {
      const promptFields = vi.fn().mockResolvedValue(null)
      const { remove, saveVariant } = setUp(promptFields)
      await waitFor(() => expect(promptFields).toHaveBeenCalled())
      expect(remove).not.toHaveBeenCalled()
      expect(saveVariant).not.toHaveBeenCalled()
    })

    it('without another signal of the same kind it still offers a new device and deleting the uses', async () => {
      const promptFields = vi.fn().mockResolvedValue(null)
      const { remove } = setUp(promptFields, [kemper, licht])
      await waitFor(() => expect(promptFields).toHaveBeenCalled())
      const [, fields] = promptFields.mock.calls[0] as [string, { options: { value: string }[]; defaultValue: string }[]]
      expect(fields[0]?.options.map((o) => o.value)).toEqual(['new', 'remove'])
      expect(fields[0]?.defaultValue).toBe('new')
      expect(remove).not.toHaveBeenCalled()
    })

    it('"Verwendungen mit löschen" lists exactly what goes, and removes it only after the red confirm', async () => {
      const promptFields = vi.fn().mockResolvedValue({ way: 'remove' })
      const confirm = vi.fn(async () => true)
      const { remove, saveVariant, saveSetup, saveRules, saveDashboard, saveBand } = setUp(promptFields, undefined, confirm)
      await waitFor(() => expect(remove).toHaveBeenCalledWith('k'))
      const [message, options] = confirm.mock.calls[0] as unknown as [string, { danger: boolean; confirmLabel: string }]
      expect(options).toMatchObject({ danger: true, confirmLabel: 'Mit Verwendungen löschen' })
      for (const line of ['2 Cues in Song A', '1 Rig-Check-Befehl', '1 Auslöser', '1 Trigger-Knopf bleibt ohne Aktion stehen', '1 Matrix-Punkt']) expect(message).toContain(line)
      expect(saveVariant).toHaveBeenCalledWith(expect.objectContaining({ cues: [cue('b', 'l')] }))
      expect(saveSetup).toHaveBeenCalledWith(expect.objectContaining({ routing: { tab: [] } }))
      expect(saveRules).toHaveBeenCalledWith({ id: 'fcb', rules: [expect.objectContaining({ id: 'r2' })] })
      expect(saveDashboard).toHaveBeenCalledWith(expect.objectContaining({ widgets: [expect.objectContaining({ config: { label: 'Solo' } })] }))
      expect(saveBand).toHaveBeenCalledWith({ id: 'band', rigCheckCues: [] })
    })

    it('cancelling the list keeps the signal and every use', async () => {
      const promptFields = vi.fn().mockResolvedValue({ way: 'remove' })
      const confirm = vi.fn(async () => false)
      const { remove, saveVariant } = setUp(promptFields, undefined, confirm)
      await waitFor(() => expect(confirm).toHaveBeenCalled())
      expect(remove).not.toHaveBeenCalled()
      expect(saveVariant).not.toHaveBeenCalled()
    })

    it('"Neues Gerät anlegen" creates a signal of the same kind with the typed name, moves every use to it and opens its editor', async () => {
      const promptFields = vi.fn().mockResolvedValueOnce({ way: 'new' }).mockResolvedValueOnce({ name: '  ', kind: 'same' }).mockResolvedValueOnce({ name: 'Kemper Stage', kind: 'same' })
      const { remove, saveDevice, saveVariant, saveSetup, onEdit } = setUp(promptFields)
      await waitFor(() => expect(onEdit).toHaveBeenCalledWith(expect.objectContaining({ name: 'Kemper Stage' })))
      expect(remove).toHaveBeenCalledWith('k')
      // An empty name asks again.
      expect(promptFields).toHaveBeenCalledTimes(3)
      expect(saveDevice).toHaveBeenCalledWith(expect.objectContaining({ name: 'Kemper Stage', capability: 'midi-input', executionTarget: null }))
      const created = (saveDevice.mock.calls[0] as unknown as [{ id: string }])[0].id
      expect(created).not.toBe('k')
      expect(onEdit).toHaveBeenCalledWith(expect.objectContaining({ id: created }))
      expect(saveVariant).toHaveBeenCalledWith(expect.objectContaining({ cues: [cue('a', created), cue('b', 'l'), cue('c', created)] }))
      expect(saveSetup).toHaveBeenCalledWith(expect.objectContaining({ routing: { tab: [{ from: { kind: 'virtual', virtualPortId: created }, to: { kind: 'port', portId: 'usb' } }] } }))
    })

    it('cancelling the name keeps the signal', async () => {
      const promptFields = vi.fn().mockResolvedValueOnce({ way: 'new' }).mockResolvedValueOnce(null)
      const { remove, saveDevice } = setUp(promptFields)
      await waitFor(() => expect(promptFields).toHaveBeenCalledTimes(2))
      expect(saveDevice).not.toHaveBeenCalled()
      expect(remove).not.toHaveBeenCalled()
    })

    describe('a new device of another add-on: the transformation table', () => {
      const kemperRig = { id: 'kp', name: 'Kemper', capability: 'kemper-control', pluginId: 'kemper-profiler', executionTarget: null }
      const kcue = (id: string, type: string, payload: Record<string, unknown>) => ({ id, time: 1, targetLogicalDeviceId: 'kp', type, payload })

      function setUpRig(promptFields: ReturnType<typeof vi.fn>) {
        const remove = vi.fn(async () => {})
        const saveVariant = vi.fn(async () => {})
        const saveDevice = vi.fn(async () => {})
        const install = vi.fn(async () => {})
        const onEdit = vi.fn()
        useDialogStore.setState({ promptFields, confirm: vi.fn(async () => false) } as never)
        useDevicesStore.setState({ devices: [] })
        usePluginsStore.setState({ installed: [], install } as never)
        useSongsStore.setState({ songs: [{ id: 's', title: 'Song A' }] } as never)
        useSongVariantsStore.setState({ variants: [{ id: 'v', songId: 's', label: 'Standard', cues: [kcue('a', 'kemper.selectRig', { performance: 2, slot: 1 }), kcue('b', 'kemper.stomp', { stomp: 'A', off: true }), kcue('c', 'kemper.selectRig', { performance: 5, slot: 3 })] }], saveVariant } as never)
        useStageMapStore.setState({ setups: [], ownSetups: [], equipment: [], ownEquipment: [], saveSetup: vi.fn() } as never)
        useMidiControllerRulesStore.setState({ docs: [], save: vi.fn() } as never)
        useDashboardsStore.setState({ dashboards: [], save: vi.fn() } as never)
        useBandSettingsStore.setState({ settings: { id: 'band' }, save: vi.fn() } as never)
        useLogicalDevicesStore.setState({ devices: [kemperRig], stored: [kemperRig], remove, save: saveDevice } as never)
        render(<LogicalDeviceRows devices={[kemperRig]} onEdit={onEdit} />)
        fireEvent.click(screen.getByRole('button', { name: 'Menü: Kemper' }))
        fireEvent.click(screen.getByRole('button', { name: 'Entfernen' }))
        return { remove, saveVariant, saveDevice, install, onEdit }
      }
      const choose = (label: string, index: number, value: string) => fireEvent.change(screen.getAllByLabelText(label)[index]!, { target: { value } })

      it('offers only add-ons of the same kind, the old one first chosen', async () => {
        const promptFields = vi.fn().mockResolvedValueOnce({ way: 'new' }).mockResolvedValueOnce(null)
        setUpRig(promptFields)
        await waitFor(() => expect(promptFields).toHaveBeenCalledTimes(2))
        const [, fields] = promptFields.mock.calls[1] as [string, { key: string; options?: { value: string }[]; defaultValue?: string }[]]
        const kind = fields.find((f) => f.key === 'kind')!
        expect(kind.defaultValue).toBe('kemper-profiler')
        expect(kind.options?.map((o) => o.value)).toContain('nux-mg30')
        // Not gear of this kind: speech, the stem separation.
        expect(kind.options?.map((o) => o.value)).not.toContain('piper-speech')
      })

      it('one row per command; nothing is applied before "Übernehmen", then mapped, deleted, rewritten and the editor opens', async () => {
        const promptFields = vi.fn().mockResolvedValueOnce({ way: 'new' }).mockResolvedValueOnce({ name: 'MG-30', kind: 'nux-mg30' })
        const { remove, saveVariant, saveDevice, install, onEdit } = setUpRig(promptFields)
        await screen.findByText('Befehle übertragen')
        expect(screen.getByText(/Kemper Profiler: Rig wählen/)).toBeTruthy()
        expect(screen.getByText(/Kemper Profiler: Stomp an\/aus/)).toBeTruthy()
        const apply = screen.getByRole('button', { name: 'Übernehmen' }) as HTMLButtonElement
        expect(apply.disabled).toBe(true)
        // The rig row opens "Werte zuordnen": one row per used value, the same rig twice would be asked once.
        fireEvent.click(screen.getByRole('button', { name: /Kemper Profiler: Rig wählen/ }))
        await screen.findByText('Werte zuordnen')
        choose('Wird zu', 0, 'map:mg30.selectPatch')
        expect(screen.getAllByLabelText('Patch')).toHaveLength(2)
        choose('Patch', 0, '1')
        expect(screen.getByRole('button', { name: /Werte offen 1/ })).toBeTruthy()
        choose('Patch', 1, '4')
        fireEvent.click(screen.getByRole('button', { name: 'Fertig' }))
        await waitFor(() => expect(screen.queryByText('Werte zuordnen')).toBeNull())
        expect(apply.disabled).toBe(true)
        fireEvent.click(screen.getByRole('button', { name: /Kemper Profiler: Stomp an\/aus/ }))
        await screen.findByText('Werte zuordnen')
        choose('Wird zu', 0, 'delete')
        fireEvent.click(screen.getByRole('button', { name: 'Fertig' }))
        await waitFor(() => expect(screen.queryByText('Werte zuordnen')).toBeNull())
        expect(screen.getByRole('status').textContent).toContain('2 Verwendungen werden übertragen, 1 gelöscht.')
        expect(saveVariant).not.toHaveBeenCalled()
        expect(apply.disabled).toBe(false)
        fireEvent.click(apply)
        await waitFor(() => expect(onEdit).toHaveBeenCalled())
        expect(install).toHaveBeenCalledWith(expect.objectContaining({ id: 'nux-mg30' }))
        expect(saveDevice).toHaveBeenCalledWith(expect.objectContaining({ name: 'MG-30', pluginId: 'nux-mg30', capability: 'mg30-control' }))
        const created = (saveDevice.mock.calls[0] as unknown as [{ id: string }])[0].id
        expect(saveVariant).toHaveBeenCalledWith(
          expect.objectContaining({
            cues: [
              { id: 'a', time: 1, targetLogicalDeviceId: created, type: 'mg30.selectPatch', payload: { program: 1 } },
              { id: 'c', time: 1, targetLogicalDeviceId: created, type: 'mg30.selectPatch', payload: { program: 4 } },
            ],
          }),
        )
        expect(remove).toHaveBeenCalledWith('kp')
      })

      it('cancelling the table keeps everything', async () => {
        const promptFields = vi.fn().mockResolvedValueOnce({ way: 'new' }).mockResolvedValueOnce({ name: 'MG-30', kind: 'nux-mg30' })
        const { remove, saveDevice } = setUpRig(promptFields)
        await screen.findByText('Befehle übertragen')
        fireEvent.click(screen.getByRole('button', { name: 'Abbrechen' }))
        await waitFor(() => expect(screen.queryByText('Befehle übertragen')).toBeNull())
        expect(saveDevice).not.toHaveBeenCalled()
        expect(remove).not.toHaveBeenCalled()
      })
    })
  })
})
