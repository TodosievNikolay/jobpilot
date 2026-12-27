import { readEvents } from './sse'
import type {
  Analysis,
  CoverLetterInput,
  ProfileSkills,
  Stats,
  User,
  Vacancy,
  VacancyDetail,
  VacancyInput,
  VacancyPage,
} from './types'

const TOKEN_KEY = 'jobpilot.token'
export const UNAUTHORIZED_EVENT = 'jobpilot:unauthorized'

// The token lives in localStorage for simplicity. A production deployment that must
// withstand XSS should move it to an httpOnly, SameSite cookie set by the API.
export const tokenStore = {
  get: () => localStorage.getItem(TOKEN_KEY),
  set: (token: string) => localStorage.setItem(TOKEN_KEY, token),
  clear: () => localStorage.removeItem(TOKEN_KEY),
}

export class ApiError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

/** FastAPI sends either a string or a list of {loc, msg} validation errors. */
export function formatDetail(detail: unknown, fallback: string): string {
  if (typeof detail === 'string') return detail
  if (Array.isArray(detail)) {
    const messages = detail.map((item: { loc?: unknown[]; msg?: string }) => {
      const field = (item.loc ?? []).filter((part) => part !== 'body').join('.')
      const message = item.msg ?? 'is invalid'
      return field ? `${field}: ${message}` : message
    })
    if (messages.length > 0) return messages.join('; ')
  }
  return fallback
}

type Query = Record<string, string | number | boolean | null | undefined>

interface Options {
  method?: string
  json?: unknown
  form?: Record<string, string>
  query?: Query
  /** Return the raw response body (a file) instead of parsing JSON. */
  blob?: boolean
  signal?: AbortSignal
}

function buildQuery(query?: Query): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined && value !== null && value !== '') params.set(key, String(value))
  }
  const text = params.toString()
  return text ? `?${text}` : ''
}

/** Sends the request and turns every failure into an `ApiError`. */
async function send(path: string, options: Options = {}): Promise<Response> {
  const headers: Record<string, string> = {}
  const token = tokenStore.get()
  if (token) headers.Authorization = `Bearer ${token}`

  let body: BodyInit | undefined
  if (options.json !== undefined) {
    headers['Content-Type'] = 'application/json'
    body = JSON.stringify(options.json)
  } else if (options.form) {
    body = new URLSearchParams(options.form)
  }

  let response: Response
  try {
    response = await fetch(`/api${path}${buildQuery(options.query)}`, {
      method: options.method ?? 'GET',
      headers,
      body,
      signal: options.signal,
    })
  } catch (error) {
    if (options.signal?.aborted) throw error // the caller stopped it: not a network problem
    throw new ApiError(0, 'Cannot reach the server. Check your connection and try again.')
  }

  if (response.status === 401 && token && token === tokenStore.get()) {
    // The session expired or was revoked: drop it and let the app go back to the login page. Not
    // when the token was replaced meanwhile (the password was changed): the new one is good.
    tokenStore.clear()
    window.dispatchEvent(new Event(UNAUTHORIZED_EVENT))
  }

  if (!response.ok) {
    let detail: unknown
    try {
      detail = ((await response.json()) as { detail?: unknown }).detail
    } catch {
      detail = undefined // not a JSON error body
    }
    throw new ApiError(response.status, formatDetail(detail, response.statusText || 'Request failed'))
  }
  return response
}

async function request<T>(path: string, options: Options = {}): Promise<T> {
  const response = await send(path, options)
  if (response.status === 204) return undefined as T
  if (options.blob) return (await response.blob()) as T
  return (await response.json()) as T
}

/**
 * Streams a cover letter and resolves with the name of what wrote it. `onText` gets the whole
 * text so far, because the server may start over (when the AI fails half-way).
 */
async function writeCoverLetter(
  input: CoverLetterInput,
  { signal, onText }: { signal: AbortSignal; onText: (text: string) => void },
): Promise<string> {
  const response = await send('/ai/cover-letter', { method: 'POST', json: input, signal })
  const lost = new ApiError(0, 'The connection was lost before the letter was finished.')
  if (!response.body) throw lost
  let text = ''
  try {
    for await (const { event, data } of readEvents(response.body)) {
      const payload = JSON.parse(data) as { text?: string; provider?: string }
      if (event === 'done') return payload.provider ?? ''
      if (event === 'restart') text = ''
      if (event === 'delta') text += payload.text ?? ''
      onText(text)
    }
  } catch (error) {
    if (signal.aborted) throw error
    throw lost
  }
  throw lost // the stream ended without "done"
}

export interface VacancyFilters {
  q?: string
  remote?: boolean
}

const PAGE_SIZE = 200 // the most the server gives at once

/** The board shows everything there is, so this reads all pages. */
async function listVacancies({ q, remote }: VacancyFilters = {}): Promise<Vacancy[]> {
  const read = (page: number) =>
    request<VacancyPage>('/vacancies', {
      query: { page_size: PAGE_SIZE, page: page > 1 ? page : undefined, q, remote: remote || undefined },
    })
  const first = await read(1)
  const others = Array.from({ length: Math.max(0, first.pages - 1) }, (_, i) => read(i + 2))
  const items = [first, ...(await Promise.all(others))].flatMap((page) => page.items)
  // A vacancy added in between moves the rest along, and one of them then comes twice.
  return [...new Map(items.map((vacancy) => [vacancy.id, vacancy])).values()]
}

export const api = {
  register: (email: string, password: string, fullName: string) =>
    request<User>('/auth/register', {
      method: 'POST',
      json: { email, password, full_name: fullName },
    }),
  login: (email: string, password: string) =>
    request<{ access_token: string }>('/auth/login', {
      method: 'POST',
      form: { username: email, password },
    }),
  me: () => request<User>('/auth/me'),
  updateMe: (changes: Partial<Pick<User, 'full_name' | 'skills' | 'about'>>) =>
    request<User>('/auth/me', { method: 'PATCH', json: changes }),
  /** Ends all sessions; the returned token starts a new one. */
  changePassword: (current: string, next: string) =>
    request<{ access_token: string }>('/auth/password', {
      method: 'POST',
      json: { current_password: current, new_password: next },
    }),
  deleteAccount: (password: string) =>
    request<void>('/auth/delete-account', { method: 'POST', json: { password } }),

  listVacancies,
  /** Active applications whose follow-up is due on or before `until` (YYYY-MM-DD). */
  reminders: (until: string) => request<Vacancy[]>('/vacancies/reminders', { query: { until } }),
  exportVacancies: () => request<Blob>('/vacancies/export.csv', { blob: true }),
  getVacancy: (id: number) => request<VacancyDetail>(`/vacancies/${id}`),
  createVacancy: (input: VacancyInput) =>
    request<VacancyDetail>('/vacancies', { method: 'POST', json: input }),
  updateVacancy: (id: number, changes: Partial<VacancyInput>) =>
    request<VacancyDetail>(`/vacancies/${id}`, { method: 'PATCH', json: changes }),
  deleteVacancy: (id: number) => request<void>(`/vacancies/${id}`, { method: 'DELETE' }),
  analyzeVacancy: (id: number) => request<Analysis>(`/vacancies/${id}/analyze`, { method: 'POST' }),

  analyzeText: (description: string) =>
    request<Analysis>('/ai/analyze', { method: 'POST', json: { description } }),
  skillsFromResume: (text: string) =>
    request<ProfileSkills>('/ai/profile-skills', { method: 'POST', json: { text } }),
  writeCoverLetter,
  stats: () => request<Stats>('/stats'),
}

export type { Vacancy }
