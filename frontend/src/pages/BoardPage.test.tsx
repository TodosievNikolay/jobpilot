import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Vacancy, VacancyDetail } from '../lib/types'
import { errorResponse, mockApi } from '../test/mockApi'
import { renderWithProviders } from '../test/render'
import { BoardPage } from './BoardPage'

afterEach(() => vi.unstubAllGlobals())
beforeEach(() => localStorage.setItem('jobpilot.token', 'tok'))

function vacancy(overrides: Partial<Vacancy>): Vacancy {
  return {
    id: 1,
    title: 'Python Developer',
    company: 'Acme',
    location: null,
    url: null,
    description: '',
    notes: '',
    status: 'wishlist',
    remote: false,
    salary_min: null,
    salary_max: null,
    currency: 'USD',
    applied_at: null,
    match_score: null,
    analysis: null,
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
    ...overrides,
  }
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
    const created: VacancyDetail = { ...vacancy({ id: 3, title: 'New role', company: 'Initech' }), history: [] }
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
    const detail: VacancyDetail = {
      ...items[0]!,
      description: 'We need Python and FastAPI.',
      history: [{ from_status: null, to_status: 'wishlist', created_at: '2026-12-01T00:00:00Z' }],
    }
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
    const detail: VacancyDetail = { ...items[0]!, history: [] }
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
