import { vi } from 'vitest'

type Handler = (request: { url: URL; method: string; body: unknown }) => unknown

export interface Call {
  method: string
  path: string
  body: unknown
}

/**
 * Replaces `fetch` with a tiny in-memory router: tests register "METHOD /path" handlers
 * and can assert on the calls that were made.
 */
export function mockApi(routes: Record<string, Handler>) {
  const calls: Call[] = []

  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://localhost')
    const method = init?.method ?? 'GET'
    let body: unknown = init?.body
    if (typeof body === 'string') {
      try {
        body = JSON.parse(body)
      } catch {
        // not JSON
      }
    } else if (body instanceof URLSearchParams) {
      body = Object.fromEntries(body)
    }
    const path = url.pathname.replace(/^\/api/, '')
    calls.push({ method, path, body })

    const handler = routes[`${method} ${path}`]
    if (!handler) {
      return new Response(JSON.stringify({ detail: `No mock for ${method} ${path}` }), {
        status: 404,
      })
    }
    const result = handler({ url, method, body })
    if (result instanceof Response) return result
    if (result === undefined) return new Response(null, { status: 204 })
    return new Response(JSON.stringify(result), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
  })

  vi.stubGlobal('fetch', fetchMock)
  return { calls, fetchMock }
}

export function errorResponse(status: number, detail: unknown): Response {
  return new Response(JSON.stringify({ detail }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}
