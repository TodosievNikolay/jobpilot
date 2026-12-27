import { afterEach, describe, expect, it, vi } from 'vitest'
import { errorResponse, mockApi } from '../test/mockApi'
import { api, ApiError, formatDetail, tokenStore, UNAUTHORIZED_EVENT } from './api'

afterEach(() => vi.unstubAllGlobals())

describe('formatDetail', () => {
  it('passes plain messages through', () => {
    expect(formatDetail('Email is already registered', 'x')).toBe('Email is already registered')
  })

  it('turns FastAPI validation errors into readable text', () => {
    const detail = [
      { loc: ['body', 'salary_min'], msg: 'Input should be >= 0' },
      { loc: ['body'], msg: 'Value error, salary_min must not exceed salary_max' },
    ]
    expect(formatDetail(detail, 'x')).toBe(
      'salary_min: Input should be >= 0; Value error, salary_min must not exceed salary_max',
    )
  })

  it('falls back when there is nothing useful', () => {
    expect(formatDetail(undefined, 'Bad Gateway')).toBe('Bad Gateway')
    expect(formatDetail([], 'Bad Gateway')).toBe('Bad Gateway')
  })
})

describe('request handling', () => {
  it('sends the bearer token when logged in', async () => {
    tokenStore.set('abc')
    const { fetchMock } = mockApi({ 'GET /auth/me': () => ({ id: 1 }) })
    await api.me()
    const init = fetchMock.mock.calls[0]?.[1] as RequestInit
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer abc')
  })

  it('logs in with a form-encoded body, as OAuth2 requires', async () => {
    const { calls } = mockApi({ 'POST /auth/login': () => ({ access_token: 't' }) })
    await api.login('a@b.co', 'secret123')
    expect(calls[0]?.body).toEqual({ username: 'a@b.co', password: 'secret123' })
  })

  it('builds the query string and skips empty filters', async () => {
    const { fetchMock } = mockApi({ 'GET /vacancies': () => ({ items: [] }) })
    await api.listVacancies({ q: 'python', remote: false })
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe('/api/vacancies?page_size=200&q=python')
  })

  it('reads all pages of the vacancies, and drops what comes twice', async () => {
    const pages: Record<string, number[]> = { 1: [5, 4], 2: [4, 3], 3: [2] }
    const { fetchMock } = mockApi({
      'GET /vacancies': ({ url }) => ({
        items: pages[url.searchParams.get('page') ?? '1']!.map((id) => ({ id })),
        pages: 3,
      }),
    })
    const list = await api.listVacancies({ remote: true })
    expect(list.map((v) => v.id)).toEqual([5, 4, 3, 2])
    expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual([
      '/api/vacancies?page_size=200&remote=true',
      '/api/vacancies?page_size=200&page=2&remote=true',
      '/api/vacancies?page_size=200&page=3&remote=true',
    ])
  })

  it('raises ApiError with the server message', async () => {
    mockApi({ 'POST /auth/register': () => errorResponse(409, 'Email is already registered') })
    await expect(api.register('a@b.co', 'secret123', '')).rejects.toMatchObject({
      name: 'ApiError',
      status: 409,
      message: 'Email is already registered',
    })
  })

  it('reports an unreachable server in plain words', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))
    const error = await api.me().catch((e: unknown) => e)
    expect(error).toBeInstanceOf(ApiError)
    expect((error as ApiError).status).toBe(0)
    expect((error as ApiError).message).toMatch(/cannot reach the server/i)
  })

  it('asks for reminders up to a date chosen by the browser', async () => {
    const { fetchMock } = mockApi({ 'GET /vacancies/reminders': () => [] })
    await api.reminders('2026-12-22')
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe('/api/vacancies/reminders?until=2026-12-22')
  })

  it('downloads the export as a file, not as JSON', async () => {
    tokenStore.set('abc')
    const { fetchMock } = mockApi({
      'GET /vacancies/export.csv': () =>
        new Response('id,title\r\n1,Python', { headers: { 'Content-Type': 'text/csv' } }),
    })

    const blob = await api.exportVacancies()

    expect(await blob.text()).toContain('1,Python')
    const init = fetchMock.mock.calls[0]?.[1] as RequestInit
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer abc') // still authenticated
  })

  it('returns undefined for 204 responses', async () => {
    mockApi({ 'DELETE /vacancies/3': () => undefined })
    await expect(api.deleteVacancy(3)).resolves.toBeUndefined()
  })

  it('drops the token and announces it when the server answers 401', async () => {
    tokenStore.set('expired')
    mockApi({ 'GET /auth/me': () => errorResponse(401, 'Invalid or expired token') })
    const listener = vi.fn()
    window.addEventListener(UNAUTHORIZED_EVENT, listener)

    await expect(api.me()).rejects.toMatchObject({ status: 401 })

    expect(tokenStore.get()).toBeNull()
    expect(listener).toHaveBeenCalledTimes(1)
    window.removeEventListener(UNAUTHORIZED_EVENT, listener)
  })

  it('keeps a token that replaced the rejected one', async () => {
    tokenStore.set('old')
    const listener = vi.fn()
    window.addEventListener(UNAUTHORIZED_EVENT, listener)
    mockApi({
      'GET /auth/me': () => {
        tokenStore.set('new') // the password was changed while this request was on its way
        return errorResponse(401, 'Invalid or expired token')
      },
    })

    await expect(api.me()).rejects.toMatchObject({ status: 401 })

    expect(tokenStore.get()).toBe('new')
    expect(listener).not.toHaveBeenCalled()
    window.removeEventListener(UNAUTHORIZED_EVENT, listener)
  })

  it('does not treat a failed login as an expired session', async () => {
    const listener = vi.fn()
    window.addEventListener(UNAUTHORIZED_EVENT, listener)
    mockApi({ 'POST /auth/login': () => errorResponse(401, 'Incorrect email or password') })

    await expect(api.login('a@b.co', 'wrong')).rejects.toMatchObject({
      message: 'Incorrect email or password',
    })

    expect(listener).not.toHaveBeenCalled() // there was no token to drop
    window.removeEventListener(UNAUTHORIZED_EVENT, listener)
  })
})
