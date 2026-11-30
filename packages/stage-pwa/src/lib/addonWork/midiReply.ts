/**
 * Attaches the listener on the input of the same device *before* sending, then waits for a message
 * starting with `prefix` (a reply can arrive faster than a listener attached afterwards - found with
 * the real MG-30 over USB, 2026-09-08). Null after the timeout or without a matching input.
 */
export async function sendAndWaitForReply(output: MIDIOutput, bytes: number[], prefix: number[], timeoutMs: number): Promise<Uint8Array | null> {
  let access: MIDIAccess
  try {
    access = await navigator.requestMIDIAccess({ sysex: true })
  } catch {
    return null
  }
  const name = (output.name ?? '').toLowerCase()
  // The input of the same device: the same name, or one contained in the other (the systems name
  // the two directions slightly differently).
  const inputs = Array.from(access.inputs.values())
  const named = (candidate: MIDIInput) => (candidate.name ?? '').toLowerCase()
  const input = name === '' ? undefined : (inputs.find((c) => named(c) === name) ?? inputs.find((c) => named(c) !== '' && (named(c).includes(name) || name.includes(named(c)))))
  if (!input) {
    output.send(bytes)
    return null
  }
  return new Promise((resolve) => {
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      input.removeEventListener('midimessage', handler)
      resolve(null)
    }, timeoutMs)
    function handler(event: MIDIMessageEvent) {
      const data = event.data
      if (!data || settled) return
      if (prefix.every((byte, i) => data[i] === byte)) {
        settled = true
        clearTimeout(timer)
        input!.removeEventListener('midimessage', handler)
        resolve(data)
      }
    }
    input.addEventListener('midimessage', handler)
    output.send(bytes)
  })
}
