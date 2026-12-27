import { fireEvent, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { saveBlob } from '../lib/download'
import { addDays, localDate } from '../lib/format'
import type { Vacancy, VacancyDetail } from '../lib/types'
import { errorResponse, mockApi } from '../test/mockApi'
import { renderWithProviders } from '../test/render'
import { BoardPage } from './BoardPage'

vi.mock('../lib/download', () => ({ saveBlob: vi.fn() }))

afterEach(() => vi.unstubAllGlobals())
beforeEach(() => localStorage.setItem('jobpilot.token', 'tok'))

function vacancy(overrides: Partial<Vacancy>): Vacancy {
  return {
    id: 1,
    title: 'Python Developer',
    company: 'Acme',
    location: null,
    url: null,
    status: 'wishlist',
    remote: false,
    salary_min: null,
    salary_max: null,
    currency: 'USD',
    applied_at: null,
    follow_up_at: null,
    match_score: null,
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
    ...overrides,
  }
}

/** The same vacancy, the way the server sends a single one. */
function withTexts(card: Vacancy, overrides: Partial<VacancyDetail> = {}): VacancyDetail {
  return { ...card, description: '', notes: '', cover_letter: '', analysis: null, history: [], ...overrides }
}

const items = [
  vacancy({ id: 1, title: 'Python Developer', company: 'Acme', remote: true, salary_min: 1000, salary_max: 3000, match_score: 82 }),
  vacancy({ id: 2, title: 'Backend Engineer', company: 'Globex', status: 'interview' }),
]

const page = (list: Vacancy[]) => ({ items: list, total: list.length, page: 1, page_size: 200, pages: 1 })

function column(name: string) {
  return screen.getByRole('region', { name })
}

describe('BoardPage', () => {
  it('puts each vacancy in the column of its status', async () => {
    mockApi({ 'GET /vacancies': () => page(items) })
    renderWithProviders(<BoardPage />)

    expect(await within(column('Wishlist')).findByText('Python Developer')).toBeInTheDocument()
    expect(within(column('Interview')).getByText('Backend Engineer')).toBeInTheDocument()
    expect(within(column('Applied')).queryByRole('listitem')).not.toBeInTheDocument()
  })

  it('shows salary, remote flag and match score on the card', async () => {
    mockApi({ 'GET /vacancies': () => page(items) })
    renderWithProviders(<BoardPage />)

    const card = (await within(column('Wishlist')).findByText('Python Developer')).closest('li') as HTMLElement
    expect(within(card).getByText('Remote')).toBeInTheDocument()
    expect(within(card).getByText('$1,000 – $3,000')).toBeInTheDocument()
    expect(within(card).getByRole('img', { name: 'Match score 82 out of 100' })).toBeInTheDocument()
  })

  it('moves a card to another column right away and tells the server', async () => {
    // a stateful fake server: after the PATCH, the next list request returns the new status
    let stored = items
    const { calls } = mockApi({
      'GET /vacancies': () => page(stored),
      'PATCH /vacancies/1': ({ body }) => {
        stored = stored.map((v) => (v.id === 1 ? { ...v, ...(body as Partial<Vacancy>) } : v))
        return { ...stored[0], history: [] }
      },
    })
    renderWithProviders(<BoardPage />)
    const select = await screen.findByLabelText('Status of Python Developer')

    await userEvent.selectOptions(select, 'applied')

    expect(await within(column('Applied')).findByText('Python Developer')).toBeInTheDocument()
    expect(within(column('Wishlist')).queryByText('Python Developer')).not.toBeInTheDocument()
    expect(calls.find((c) => c.method === 'PATCH')).toMatchObject({
      path: '/vacancies/1',
      body: { status: 'applied' },
    })
  })

  it('puts the card back and shows an error when the server refuses the move', async () => {
    mockApi({
      'GET /vacancies': () => page(items),
      'PATCH /vacancies/1': () => errorResponse(500, 'Boom'),
    })
    renderWithProviders(<BoardPage />)
    const select = await screen.findByLabelText('Status of Python Developer')

    await userEvent.selectOptions(select, 'offer')

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not move the vacancy: Boom')
    expect(within(column('Wishlist')).getByText('Python Developer')).toBeInTheDocument()
  })

  it('invites the user to add a first vacancy when the board is empty', async () => {
    mockApi({ 'GET /vacancies': () => page([]) })
    renderWithProviders(<BoardPage />)
    expect(await screen.findByText('No vacancies yet')).toBeInTheDocument()
  })

  it('creates a vacancy from the dialog', async () => {
    const created = withTexts(vacancy({ id: 3, title: 'New role', company: 'Initech' }))
    const { calls } = mockApi({
      'GET /vacancies': () => page([]),
      'POST /vacancies': () => created,
    })
    renderWithProviders(<BoardPage />)

    await userEvent.click(await screen.findByRole('button', { name: 'Add to Applied' }))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByLabelText('Status')).toHaveValue('applied') // the column it was opened from
    await userEvent.type(within(dialog).getByLabelText('Title'), 'New role')
    await userEvent.type(within(dialog).getByLabelText('Company'), 'Initech')
    await userEvent.type(within(dialog).getByLabelText('Salary from'), '1500')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))

    await vi.waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(calls.find((c) => c.method === 'POST')?.body).toMatchObject({
      title: 'New role',
      company: 'Initech',
      status: 'applied',
      salary_min: 1500,
      salary_max: null,
      location: null,
      currency: 'USD',
    })
  })

  it('analyses a vacancy after saving the form, and shows the result', async () => {
    const detail = withTexts(items[0]!, {
      description: 'We need Python and FastAPI.',
      history: [{ from_status: null, to_status: 'wishlist', created_at: '2026-12-01T00:00:00Z' }],
    })
    const analysis = {
      required_skills: ['Python', 'FastAPI'],
      nice_to_have_skills: [],
      seniority: 'junior',
      min_years_experience: null,
      summary: 'Junior-level role.',
      provider: 'heuristic',
      matched_skills: ['Python'],
      missing_skills: ['FastAPI'],
      match_score: 67,
      analyzed_at: '2026-12-18T10:00:00Z',
    }
    const { calls } = mockApi({
      'GET /vacancies': () => page(items),
      'GET /vacancies/1': () => detail,
      'PATCH /vacancies/1': () => detail,
      'POST /vacancies/1/analyze': () => analysis,
    })
    renderWithProviders(<BoardPage />)

    await userEvent.click(await screen.findByRole('button', { name: 'Python Developer' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Analyze with AI' }))

    expect(await within(dialog).findByRole('img', { name: 'Match score 67 out of 100' })).toBeInTheDocument()
    const sequence = calls.filter((c) => c.method !== 'GET').map((c) => `${c.method} ${c.path}`)
    expect(sequence).toEqual(['PATCH /vacancies/1', 'POST /vacancies/1/analyze']) // save first, then analyse
  })

  it('asks for confirmation before deleting', async () => {
    const detail = withTexts(items[0]!)
    const { calls } = mockApi({
      'GET /vacancies': () => page(items),
      'GET /vacancies/1': () => detail,
      'DELETE /vacancies/1': () => undefined,
    })
    renderWithProviders(<BoardPage />)
    await userEvent.click(await screen.findByRole('button', { name: 'Python Developer' }))
    const dialog = await screen.findByRole('dialog')

    await userEvent.click(await within(dialog).findByRole('button', { name: 'Delete' }))
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false)

    await userEvent.click(within(dialog).getByRole('button', { name: 'Yes, delete' }))
    await vi.waitFor(() => expect(calls.some((c) => c.method === 'DELETE')).toBe(true))
  })

  it('closes the dialog with Escape', async () => {
    mockApi({ 'GET /vacancies': () => page([]) })
    renderWithProviders(<BoardPage />)
    await userEvent.click(await screen.findByRole('button', { name: '+ Add vacancy' }))
    expect(screen.getByRole('dialog')).toBeInTheDocument()

    await userEvent.keyboard('{Escape}')

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })
})

describe('follow-ups', () => {
  const today = localDate()

  it('lists what is due and lets the user snooze it', async () => {
    const overdue = vacancy({
      id: 5,
      title: 'Overdue role',
      company: 'Initech',
      status: 'applied',
      follow_up_at: addDays(today, -2),
    })
    let reminders = [overdue]
    const { calls } = mockApi({
      'GET /vacancies': () => page([overdue]),
      'GET /vacancies/reminders': () => reminders,
      'PATCH /vacancies/5': ({ body }) => {
        reminders = []
        return { ...overdue, ...(body as object), history: [] }
      },
    })
    renderWithProviders(<BoardPage />)

    const panel = await screen.findByRole('region', { name: 'Follow-ups' })
    expect(within(panel).getByText('Overdue role')).toBeInTheDocument()
    expect(within(panel).getByText('Overdue by 2d')).toBeInTheDocument()
    expect(calls.find((c) => c.path === '/vacancies/reminders')).toBeDefined()

    await userEvent.click(within(panel).getByRole('button', { name: 'Snooze Overdue role for 3 days' }))

    expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({ follow_up_at: addDays(today, 3) })
    await vi.waitFor(() =>
      expect(screen.queryByRole('region', { name: 'Follow-ups' })).not.toBeInTheDocument(),
    )
  })

  it('clears the date when a follow-up is marked as done', async () => {
    const due = vacancy({ id: 6, title: 'Due role', status: 'interview', follow_up_at: today })
    const { calls } = mockApi({
      'GET /vacancies': () => page([due]),
      'GET /vacancies/reminders': () => [due],
      'PATCH /vacancies/6': () => ({ ...due, follow_up_at: null, history: [] }),
    })
    renderWithProviders(<BoardPage />)
    const panel = await screen.findByRole('region', { name: 'Follow-ups' })
    expect(within(panel).getByText('Follow up today')).toBeInTheDocument()

    await userEvent.click(
      within(panel).getByRole('button', { name: 'Mark the follow-up for Due role as done' }),
    )

    await vi.waitFor(() =>
      expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({ follow_up_at: null }),
    )
  })

  it('shows nothing when no follow-up is due, or when the reminders cannot be loaded', async () => {
    mockApi({ 'GET /vacancies': () => page(items) }) // no reminders route: the request fails
    renderWithProviders(<BoardPage />)

    await screen.findByText('Python Developer')

    expect(screen.queryByRole('region', { name: 'Follow-ups' })).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('marks active cards, and ignores a stale date on a closed one', async () => {
    mockApi({
      'GET /vacancies': () =>
        page([
          vacancy({ id: 1, title: 'Active one', status: 'applied', follow_up_at: addDays(today, 1) }),
          vacancy({ id: 2, title: 'Closed one', status: 'rejected', follow_up_at: addDays(today, 1) }),
        ]),
      'GET /vacancies/reminders': () => [],
    })
    renderWithProviders(<BoardPage />)

    expect(await within(column('Applied')).findByText('Follow up tomorrow')).toBeInTheDocument()
    expect(within(column('Rejected')).getByText('Closed one')).toBeInTheDocument()
    expect(within(column('Rejected')).queryByText('Follow up tomorrow')).not.toBeInTheDocument()
  })
})

describe('follow-up date in the dialog', () => {
  const detail = (overrides: Partial<Vacancy> = {}) => withTexts(vacancy({ id: 1, ...overrides }))

  async function openAndSave(change: () => Promise<void> | void) {
    await userEvent.click(await screen.findByRole('button', { name: 'Python Developer' }))
    const dialog = await screen.findByRole('dialog')
    await within(dialog).findByLabelText('Follow up on')
    await change()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
  }

  const routes = (stored: VacancyDetail) => ({
    'GET /vacancies': () => page([stored]),
    'GET /vacancies/reminders': () => [],
    'GET /vacancies/1': () => stored,
    'PATCH /vacancies/1': () => stored,
  })

  it('does not send the date when only the status changed, so the server can schedule it', async () => {
    const { calls } = mockApi(routes(detail()))
    renderWithProviders(<BoardPage />)

    await openAndSave(() =>
      userEvent.selectOptions(within(screen.getByRole('dialog')).getByLabelText('Status'), 'applied'),
    )

    await vi.waitFor(() => expect(calls.some((c) => c.method === 'PATCH')).toBe(true))
    const body = calls.find((c) => c.method === 'PATCH')?.body as Record<string, unknown>
    expect(body.status).toBe('applied')
    expect(body).not.toHaveProperty('follow_up_at')
  })

  it('sends the date the user chose', async () => {
    const { calls } = mockApi(routes(detail({ status: 'applied', follow_up_at: '2026-12-30' })))
    renderWithProviders(<BoardPage />)

    await openAndSave(() => {
      fireEvent.change(screen.getByLabelText('Follow up on'), { target: { value: '2027-01-15' } })
    })
    await vi.waitFor(() => expect(calls.some((c) => c.method === 'PATCH')).toBe(true))
    expect(calls.find((c) => c.method === 'PATCH')?.body).toMatchObject({ follow_up_at: '2027-01-15' })
  })

  it('treats an emptied date field as "no reminder"', async () => {
    const { calls } = mockApi(routes(detail({ status: 'applied', follow_up_at: '2026-12-30' })))
    renderWithProviders(<BoardPage />)

    await openAndSave(() => {
      fireEvent.change(screen.getByLabelText('Follow up on'), { target: { value: '' } })
    })

    await vi.waitFor(() => expect(calls.some((c) => c.method === 'PATCH')).toBe(true))
    expect(calls.find((c) => c.method === 'PATCH')?.body).toMatchObject({ follow_up_at: null })
  })

  it('shows the stored dates and sends the applied date', async () => {
    const { calls } = mockApi(
      routes(detail({ status: 'applied', applied_at: '2026-12-10', follow_up_at: '2026-12-17' })),
    )
    renderWithProviders(<BoardPage />)

    await openAndSave(() => {
      expect(screen.getByLabelText('Applied on')).toHaveValue('2026-12-10')
      expect(screen.getByLabelText('Follow up on')).toHaveValue('2026-12-17')
    })

    await vi.waitFor(() => expect(calls.some((c) => c.method === 'PATCH')).toBe(true))
    expect(calls.find((c) => c.method === 'PATCH')?.body).toMatchObject({ applied_at: '2026-12-10' })
  })
})

describe('export', () => {
  beforeEach(() => vi.mocked(saveBlob).mockClear())

  it('downloads the vacancies as a CSV file', async () => {
    mockApi({
      'GET /vacancies': () => page(items),
      'GET /vacancies/reminders': () => [],
      'GET /vacancies/export.csv': () =>
        new Response('id,title\r\n1,Python Developer', { headers: { 'Content-Type': 'text/csv' } }),
    })
    renderWithProviders(<BoardPage />)

    await userEvent.click(await screen.findByRole('button', { name: 'Export CSV' }))

    await vi.waitFor(() => expect(saveBlob).toHaveBeenCalledOnce())
    const [blob, filename] = vi.mocked(saveBlob).mock.calls[0]!
    expect(filename).toBe('jobpilot-vacancies.csv')
    expect(await blob.text()).toContain('Python Developer')
  })

  it('reports a failed export instead of failing silently', async () => {
    mockApi({
      'GET /vacancies': () => page(items),
      'GET /vacancies/reminders': () => [],
      'GET /vacancies/export.csv': () => errorResponse(500, 'Boom'),
    })
    renderWithProviders(<BoardPage />)

    await userEvent.click(await screen.findByRole('button', { name: 'Export CSV' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not export: Boom')
    expect(saveBlob).not.toHaveBeenCalled()
  })
})

describe('the dialog never overwrites newer data with what it showed earlier', () => {
  /** Remembers changes and, like the real API, fills in the dates when a vacancy is applied to. */
  function statefulServer() {
    let stored = withTexts(vacancy({ id: 1 }), { description: 'We need Python.' })
    const api = mockApi({
      'GET /vacancies': () => page([stored]),
      'GET /vacancies/reminders': () => [],
      'GET /vacancies/1': () => stored,
      'PATCH /vacancies/1': ({ body }) => {
        const changes = body as Partial<Vacancy>
        const applied = changes.status === 'applied' && stored.status !== 'applied'
        stored = { ...stored, ...changes }
        if (applied) {
          stored.applied_at ??= '2026-12-24'
          if (!('follow_up_at' in changes)) stored.follow_up_at = '2026-12-31'
        }
        return stored
      },
      'POST /vacancies/1/analyze': () => errorResponse(429, 'Too many AI requests'),
    })
    return { ...api, stored: () => stored }
  }

  it('opens with the current status after the card was moved on the board', async () => {
    const server = statefulServer()
    renderWithProviders(<BoardPage />)

    // Open and close once, so that an old copy could be cached.
    await userEvent.click(await screen.findByRole('button', { name: 'Python Developer' }))
    await within(await screen.findByRole('dialog')).findByLabelText('Status')
    await userEvent.keyboard('{Escape}')
    await userEvent.selectOptions(screen.getByLabelText('Status of Python Developer'), 'applied')
    await vi.waitFor(() => expect(server.stored().status).toBe('applied'))

    await userEvent.click(screen.getByRole('button', { name: 'Python Developer' }))
    const dialog = await screen.findByRole('dialog')
    expect(await within(dialog).findByLabelText('Status')).toHaveValue('applied')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))

    await vi.waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(server.stored()).toMatchObject({ status: 'applied', follow_up_at: '2026-12-31' })
  })

  it('keeps the dates the server filled in when the form is analysed and then saved', async () => {
    const server = statefulServer()
    renderWithProviders(<BoardPage />)
    await userEvent.click(await screen.findByRole('button', { name: 'Python Developer' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.selectOptions(await within(dialog).findByLabelText('Status'), 'applied')

    // The analysis itself fails here: the form was saved before it all the same.
    await userEvent.click(within(dialog).getByRole('button', { name: 'Analyze with AI' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Too many AI requests')
    expect(within(dialog).getByLabelText('Applied on')).toHaveValue('2026-12-24')
    expect(within(dialog).getByLabelText('Follow up on')).toHaveValue('2026-12-31')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))

    await vi.waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(server.stored()).toMatchObject({ applied_at: '2026-12-24', follow_up_at: '2026-12-31' })
  })
})
