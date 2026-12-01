/**
 * The connections this host holds to network devices (a Ui24R, manifest `wsDevice`), by Logical Device (`hostDeviceInputs.ts` opens and closes them).
 * An add-on sends into one only through `capability.ws-out` with the grant for that device (`ws-out:<logicalDeviceId>`) - StageBoard's, for the one
 * request it serves.
 */
const open = new Map<string, WebSocket>()

export const hostDeviceSockets = {
  set(deviceId: string, socket: WebSocket): void {
    open.set(deviceId, socket)
  },
  delete(deviceId: string, socket?: WebSocket): void {
    if (!socket || open.get(deviceId) === socket) open.delete(deviceId)
  },
  isOpen(deviceId: string): boolean {
    return open.get(deviceId)?.readyState === WebSocket.OPEN
  },
  /** False when the device has no open connection here. */
  send(deviceId: string, text: string): boolean {
    const socket = open.get(deviceId)
    if (socket?.readyState !== WebSocket.OPEN) return false
    socket.send(text)
    return true
  },
}

export type DeviceSockets = Pick<typeof hostDeviceSockets, 'send'>
