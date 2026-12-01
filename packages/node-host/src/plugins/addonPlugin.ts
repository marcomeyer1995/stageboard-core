import { hostMessage, type IShowControlPlugin, type PluginContext, type ShowControlEvent, type ShowControlResult } from 'shared-types'
import { addonHelperStatus, addonMissingTool } from '../addons/helpers.js'
import { sharedAddonMethods, type AddonInfo, type AddonMethods } from '../addons/addonMethods.js'
import { hostDeviceSockets } from '../deviceSockets.js'

/**
 * What the host registers for an installed add-on (#964): one plug-in per add-on, made from its **manifest** - the capabilities it provides and the helpers it
 * needs - and never from code written for that add-on. The work itself is the add-on's methods (docs/36); this is only the registry's handle, so the band's
 * installation shows up, "Testen" says whether this device has the program the add-on needs, and the device reports its health.
 */
export function createAddonPlugin(info: AddonInfo, options: { methods?: AddonMethods } = {}): IShowControlPlugin {
  let context: PluginContext | undefined
  return {
    name: info.id,
    version: '0.0.1',
    capabilities: info.capabilities,
    init(ctx: PluginContext) {
      context = ctx
      const missing = addonMissingTool(info.helpers)
      if (missing) ctx.log.error(`${info.id}: "${missing}" is not on this device - the add-on will report it when asked`)
      else ctx.log.info(`${info.id} ready`)
    },
    async trigger(event: ShowControlEvent): Promise<ShowControlResult> {
      // A device add-on with no port (a mock desk, a light that is not there): its cue goes to its `event` method as it is, naming the device.
      // A network device's (a Ui24R): its connection held here is granted for this cue - not connected here, it says so.
      if (info.wsDevice && (!event.logicalDeviceId || !hostDeviceSockets.isOpen(event.logicalDeviceId))) return { status: 'error', ...hostMessage('device.notConnected') }
      if ((event.type !== 'test' || info.wsDevice) && info.events) {
        const grants = info.wsDevice && event.logicalDeviceId ? [`ws-out:${event.logicalDeviceId}`] : undefined
        const answer = await (options.methods ?? sharedAddonMethods()).call(info.id, 'event', { type: event.type, ...(event.payload ? { payload: event.payload } : {}), ...(event.logicalDeviceId ? { device: event.logicalDeviceId } : {}) }, grants ? { grants } : undefined)
        if (!answer.ok) {
          context?.log.error(`${info.id}: the add-on did not answer`, { type: event.type, code: answer.error.code })
          return { status: 'error', message: answer.error.message }
        }
        return answer.body as ShowControlResult
      }
      if (event.type !== 'test') return { status: 'error', ...hostMessage('plugin.unknownEvent', { plugin: info.id, type: event.type }) }
      const missing = addonMissingTool(info.helpers)
      context?.log.info(`${info.id} test`, { ok: missing === null })
      if (missing !== null) return { status: 'error', ...hostMessage('addon.toolMissing', { tool: missing, addon: info.id }) }
      // What its helpers say about themselves (the program's version and when it was last checked for updates, #988).
      const said = addonHelperStatus(info.helpers)
      return said.length > 0 ? { status: 'ok', message: said.join(' · ') } : { status: 'ok' }
    },
  }
}
