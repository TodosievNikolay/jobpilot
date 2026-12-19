import type {
  Analysis,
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
}

function buildQuery(query?: Query): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined && value !== null && value !== '') params.set(key, String(value))
  }
  const text = params.toString()
  return text ? `?${text}` : ''
}

async function request<T>(path: string, options: Options = {}): Promise<T> {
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
    })
  } catch {
    throw new ApiError(0, 'Cannot reach the server. Check your connection and try again.')
  }

  if (response.status === 401 && token) {
    // The session expired or was revoked: drop it and let the app go back to the login page.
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

  if (response.status === 204) return undefined as T
  if (options.blob) return (await response.blob()) as T
  return (await response.json()) as T
}

export interface VacancyFilters {
  q?: string
  remote?: boolean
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
  updateMe: (changes: Partial<Pick<User, 'full_name' | 'skills'>>) =>
    request<User>('/auth/me', { method: 'PATCH', json: changes }),

  listVacancies: (filters: VacancyFilters = {}) =>
    request<VacancyPage>('/vacancies', {
      query: { page_size: 200, q: filters.q, remote: filters.remote || undefined },
    }),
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
  stats: () => request<Stats>('/stats'),
}

export type { Vacancy }
