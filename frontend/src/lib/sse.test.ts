import { describe, expect, it } from 'vitest'
import { streamedResponse } from '../test/mockApi'
import { readEvents, type ServerEvent } from './sse'

async function readAll(chunks: (string | Uint8Array)[]): Promise<ServerEvent[]> {
  const stream = streamedResponse()
  for (const chunk of chunks) {
    if (typeof chunk === 'string') stream.send(chunk)
    else stream.sendBytes(chunk)
  }
  stream.close()
  const events: ServerEvent[] = []
  for await (const event of readEvents(stream.response.body!)) events.push(event)
  return events
}

describe('readEvents', () => {
  it('reads named and unnamed events', async () => {
    expect(await readAll(['event: delta\ndata: {"a":1}\n\ndata: plain\n\n'])).toEqual([
      { event: 'delta', data: '{"a":1}' },
      { event: 'message', data: 'plain' },
    ])
  })

  it('gives the same result wherever the network cuts the stream, even inside a character', async () => {
    const bytes = new TextEncoder().encode('event: delta\ndata: Привіт, Łódź 🙂\n\nevent: done\ndata: {}\n\n')
    const expected = [
      { event: 'delta', data: 'Привіт, Łódź 🙂' },
      { event: 'done', data: '{}' },
    ]
    for (let cut = 1; cut < bytes.length; cut++) {
      expect(await readAll([bytes.slice(0, cut), bytes.slice(cut)])).toEqual(expected)
    }
  })

  it('skips keep-alive comments and other fields, and accepts Windows line endings', async () => {
    expect(await readAll([': ping\n\n', 'id: 7\r\nretry: 10\r\nevent: x\r\ndata:1\r\ndata: 2\r\n\r\n'])).toEqual([
      { event: 'x', data: '1\n2' },
    ])
  })

  it('drops an event that was cut off', async () => {
    expect(await readAll(['data: whole\n\ndata: ha'])).toEqual([{ event: 'message', data: 'whole' }])
  })

  it('hangs up when the caller stops reading', async () => {
    const stream = streamedResponse()
    stream.send('data: 1\n\ndata: 2\n\n')
    for await (const event of readEvents(stream.response.body!)) {
      expect(event.data).toBe('1')
      break
    }
    expect(stream.cancelled).toHaveBeenCalledTimes(1)
  })
})
