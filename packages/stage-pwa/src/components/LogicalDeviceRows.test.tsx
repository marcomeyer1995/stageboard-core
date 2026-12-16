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

    function setUp(promptFields: ReturnType<typeof vi.fn>, devices = [kemper, kemper2, licht]) {
      const remove = vi.fn(async () => {})
      const saveVariant = vi.fn(async () => {})
      const saveSetup = vi.fn(async () => {})
      useDialogStore.setState({ promptFields, alert: vi.fn(async () => {}) } as never)
      useDevicesStore.setState({ devices: [] })
      usePluginsStore.setState({ installed: [] } as never)
      useSongsStore.setState({ songs: [{ id: 's', title: 'Song A' }] } as never)
      useSongVariantsStore.setState({ variants: [{ id: 'v', songId: 's', label: 'Standard', cues: [cue('a', 'k'), cue('b', 'l'), cue('c', 'k')] }], saveVariant } as never)
      useStageMapStore.setState({ setups: [{ id: 'standard', name: 'Standard', routing: { tab: [{ from: { kind: 'virtual', virtualPortId: 'k' }, to: { kind: 'port', portId: 'usb' } }] } }], ownSetups: [], equipment: [], ownEquipment: [], saveSetup } as never)
      useLogicalDevicesStore.setState({ devices: devices, remove } as never)
      render(<LogicalDeviceRows devices={[kemper]} onEdit={() => {}} />)
      fireEvent.click(screen.getByRole('button', { name: 'Menü: Kemper' }))
      fireEvent.click(screen.getByRole('button', { name: 'Entfernen' }))
      return { remove, saveVariant, saveSetup }
    }

    it('a signal in cues is deleted only with a target; afterwards every cue points to it', async () => {
      const promptFields = vi.fn().mockResolvedValue({ to: 'k2' })
      const { remove, saveVariant, saveSetup } = setUp(promptFields)
      await waitFor(() => expect(remove).toHaveBeenCalledWith('k'))
      const [, fields] = promptFields.mock.calls[0] as [string, { label: string; options: { value: string }[] }[]]
      // How often and where, and only signals of the same kind to pick.
      expect(fields[0]?.label).toContain('2 Cues in Song A')
      expect(fields[0]?.label).toContain('1 Matrix-Punkt')
      expect(fields[0]?.options.map((o) => o.value)).toEqual(['k2'])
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

    it('without another signal of the same kind it says so and deletes nothing', async () => {
      const promptFields = vi.fn()
      const { remove } = setUp(promptFields, [kemper, licht])
      await waitFor(() => expect(useDialogStore.getState().alert).toHaveBeenCalled())
      expect(promptFields).not.toHaveBeenCalled()
      expect(remove).not.toHaveBeenCalled()
    })
  })
})
