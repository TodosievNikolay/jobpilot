export interface ServerEvent {
  event: string
  data: string
}

/**
 * Reads server-sent events from a fetch response. The browser's own `EventSource` cannot be used:
 * it only sends GET requests, and without our Authorization header.
 */
export async function* readEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<ServerEvent> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let event = 'message'
  let data: string[] = []
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return // an event without its closing empty line is incomplete: drop it
      // A network chunk can end anywhere, even inside a character: `stream` keeps the rest.
      buffer += decoder.decode(value, { stream: true })
      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''
      for (const raw of lines) {
        const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw
        if (line === '') {
          if (data.length > 0) yield { event, data: data.join('\n') }
          event = 'message'
          data = []
          continue
        }
        const colon = line.indexOf(':')
        const field = colon === -1 ? line : line.slice(0, colon)
        const text = colon === -1 ? '' : line.slice(colon + 1).replace(/^ /, '')
        if (field === 'event') event = text
        else if (field === 'data') data.push(text)
        // Everything else is of no use here: comments (": ping" keeps the connection open), ids.
      }
    }
  } finally {
    // Reached early when the caller stops reading: hang up, so the server stops writing.
    await reader.cancel().catch(() => undefined)
  }
}
