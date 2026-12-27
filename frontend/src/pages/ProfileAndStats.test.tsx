import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Analysis, Stats, User, VacancyDetail } from '../lib/types'
import { errorResponse, mockApi } from '../test/mockApi'
import { renderWithProviders } from '../test/render'
import { AnalyzePage } from './AnalyzePage'
import { ProfilePage } from './ProfilePage'
import { StatsPage } from './StatsPage'

afterEach(() => vi.unstubAllGlobals())
beforeEach(() => localStorage.setItem('jobpilot.token', 'tok'))

const me: User = { id: 1, email: 'a@b.co', full_name: 'Alice', skills: ['Python'], about: '', created_at: '2026-01-01T00:00:00Z' }

describe('ProfilePage', () => {
  it('adds skills without duplicates and saves them', async () => {
    const { calls } = mockApi({
      'GET /auth/me': () => me,
      'PATCH /auth/me': ({ body }) => ({ ...me, ...(body as object) }),
    })
    renderWithProviders(<ProfilePage />)
    const input = await screen.findByLabelText('Add a skill')

    await userEvent.type(input, 'FastAPI{Enter}')
    await userEvent.type(input, 'python{Enter}') // already there, different case
    await userEvent.click(screen.getByRole('button', { name: '+ Docker' }))
    await userEvent.click(screen.getByRole('button', { name: 'Save profile' }))

    expect(await screen.findByRole('status')).toHaveTextContent('Saved.')
    expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({
      full_name: 'Alice',
      skills: ['Python', 'FastAPI', 'Docker'],
      about: '',
    })
  })

  it('removes a skill', async () => {
    mockApi({ 'GET /auth/me': () => me })
    renderWithProviders(<ProfilePage />)

    await userEvent.click(await screen.findByRole('button', { name: 'Remove Python' }))

    expect(screen.queryByRole('button', { name: 'Remove Python' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '+ Python' })).toBeInTheDocument() // back in the suggestions
  })

  it('saves what the user wrote about themselves', async () => {
    const { calls } = mockApi({
      'GET /auth/me': () => ({ ...me, about: 'I like APIs.' }),
      'PATCH /auth/me': ({ body }) => ({ ...me, ...(body as object) }),
    })
    renderWithProviders(<ProfilePage />)
    const about = await screen.findByRole('textbox', { name: /About you/ })
    expect(about).toHaveValue('I like APIs.')

    await userEvent.type(about, ' And tests.')
    await userEvent.click(screen.getByRole('button', { name: 'Save profile' }))

    expect(await screen.findByText('Saved.')).toBeInTheDocument()
    expect(calls.find((c) => c.method === 'PATCH')?.body).toMatchObject({ about: 'I like APIs. And tests.' })
  })

  describe('resume import', () => {
    const resume = 'Built data pipelines with Kafka and Terraform, in Python.'

    async function openImport() {
      await userEvent.click(await screen.findByText('Import skills from your resume'))
    }

    it('suggests only the skills that are new, and adds them to the profile', async () => {
      const { calls } = mockApi({
        'GET /auth/me': () => me,
        'POST /ai/profile-skills': () => ({
          skills: ['Python', 'Kafka', 'Terraform'],
          provider: 'heuristic',
        }),
        'PATCH /auth/me': ({ body }) => ({ ...me, ...(body as object) }),
      })
      renderWithProviders(<ProfilePage />)
      await openImport()
      const find = screen.getByRole('button', { name: 'Find skills' })
      expect(find).toBeDisabled() // nothing pasted yet

      await userEvent.type(screen.getByLabelText('Resume text'), resume)
      await userEvent.click(find)

      // Python is already in the profile, so only the other two are offered
      expect(await screen.findByText(/Found 2 new skills/)).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Add Python from resume' })).not.toBeInTheDocument()
      expect(calls.find((c) => c.path === '/ai/profile-skills')?.body).toEqual({ text: resume })

      await userEvent.click(screen.getByRole('button', { name: 'Add Kafka from resume' }))
      expect(screen.getByRole('button', { name: 'Remove Kafka' })).toBeInTheDocument()
      await userEvent.click(screen.getByRole('button', { name: 'Add all (1)' }))
      await userEvent.click(screen.getByRole('button', { name: 'Save profile' }))

      expect(await screen.findByText('Saved.')).toBeInTheDocument()
      expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({
        full_name: 'Alice',
        skills: ['Python', 'Kafka', 'Terraform'],
        about: '',
      })
    })

    it('says so when nothing is recognised', async () => {
      mockApi({
        'GET /auth/me': () => me,
        'POST /ai/profile-skills': () => ({ skills: [], provider: 'heuristic' }),
      })
      renderWithProviders(<ProfilePage />)
      await openImport()

      await userEvent.type(screen.getByLabelText('Resume text'), 'I enjoy long walks on the beach.')
      await userEvent.click(screen.getByRole('button', { name: 'Find skills' }))

      expect(await screen.findByText('No known technologies were found in this text.')).toBeInTheDocument()
    })

    it('says so when everything found is already in the profile', async () => {
      mockApi({
        'GET /auth/me': () => me,
        'POST /ai/profile-skills': () => ({ skills: ['python'], provider: 'heuristic' }),
      })
      renderWithProviders(<ProfilePage />)
      await openImport()

      await userEvent.type(screen.getByLabelText('Resume text'), resume)
      await userEvent.click(screen.getByRole('button', { name: 'Find skills' }))

      expect(await screen.findByText('Everything found is already in your profile.')).toBeInTheDocument()
    })

    it('shows why the lookup failed', async () => {
      mockApi({
        'GET /auth/me': () => me,
        'POST /ai/profile-skills': () => errorResponse(429, 'Too many AI requests, try again later'),
      })
      renderWithProviders(<ProfilePage />)
      await openImport()

      await userEvent.type(screen.getByLabelText('Resume text'), resume)
      await userEvent.click(screen.getByRole('button', { name: 'Find skills' }))

      expect(await screen.findByRole('alert')).toHaveTextContent('Too many AI requests')
    })
  })
})

describe('AnalyzePage', () => {
  it('keeps the button disabled until there is enough text, and fills in an example', async () => {
    mockApi({ 'GET /auth/me': () => me })
    renderWithProviders(<AnalyzePage />)
    const button = await screen.findByRole('button', { name: 'Analyze' })
    expect(button).toBeDisabled()

    await userEvent.click(screen.getByRole('button', { name: 'Use an example' }))

    const textarea = screen.getByLabelText<HTMLTextAreaElement>('Job description')
    expect(textarea.value).toContain('FastAPI')
    expect(button).toBeEnabled()
  })

  it('warns when the profile has no skills', async () => {
    mockApi({ 'GET /auth/me': () => ({ ...me, skills: [] }) })
    renderWithProviders(<AnalyzePage />)
    expect(await screen.findByRole('link', { name: 'Add your skills' })).toHaveAttribute('href', '/profile')
  })

  it('saves the analysed posting to the board together with its score', async () => {
    const analysis: Analysis = {
      required_skills: ['Python'], nice_to_have_skills: [], seniority: 'junior', min_years_experience: null,
      summary: 'Junior-level role.', provider: 'heuristic', matched_skills: ['Python'], missing_skills: [],
      match_score: 100, analyzed_at: '2026-12-27T10:00:00Z',
    }
    const { calls } = mockApi({
      'GET /auth/me': () => me,
      'POST /ai/analyze': () => analysis,
      'POST /vacancies': ({ body }) => ({ ...(body as VacancyDetail), id: 7, analysis: null, history: [] }),
      'POST /vacancies/7/analyze': () => analysis,
    })
    renderWithProviders(<AnalyzePage />)
    const posting = await screen.findByLabelText('Job description')
    await userEvent.type(posting, 'We are looking for a Python developer.')
    await userEvent.click(screen.getByRole('button', { name: 'Analyze' }))
    const save = await screen.findByRole('button', { name: 'Save to the board' })
    await userEvent.type(posting, ' Typed later.')

    await userEvent.click(save)
    const dialog = within(screen.getByRole('dialog', { name: 'New vacancy' }))
    expect(dialog.getByLabelText('Job description')).toHaveValue('We are looking for a Python developer.')
    await userEvent.type(dialog.getByLabelText('Title'), 'Python Developer')
    await userEvent.type(dialog.getByLabelText('Company'), 'Acme')
    await userEvent.click(dialog.getByRole('button', { name: 'Save' }))

    expect(await screen.findByRole('link', { name: 'Open the board' })).toHaveAttribute('href', '/')
    await vi.waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(calls.filter((c) => c.method === 'POST').map((c) => c.path)).toEqual([
      '/ai/analyze',
      '/vacancies',
      '/vacancies/7/analyze',
    ])
  })
})

const stats: Stats = {
  total: 4,
  by_status: { wishlist: 1, applied: 1, interview: 0, offer: 1, rejected: 1 },
  active: 1,
  applications_sent: 3,
  interview_rate: 0.667,
  avg_match_score: 61.5,
  top_skills: [{ skill: 'Python', count: 3 }],
  skill_gaps: [{ skill: 'Django', count: 2 }],
  salary: [{ currency: 'USD', vacancies: 2, avg_min: 2000, avg_max: 3000 }],
}

describe('StatsPage', () => {
  it('shows the numbers', async () => {
    mockApi({ 'GET /stats': () => stats })
    renderWithProviders(<StatsPage />)

    expect(await screen.findByText('67%')).toBeInTheDocument() // reached an interview
    expect(screen.getByText('62')).toBeInTheDocument() // average match, rounded
    const gaps = screen.getByRole('heading', { name: 'Skills to learn' }).closest('section') as HTMLElement
    expect(within(gaps).getByText('Django')).toBeInTheDocument()
    expect(screen.getByText('$2,000 – $3,000')).toBeInTheDocument()
  })

  it('explains itself when there is no data', async () => {
    mockApi({ 'GET /stats': () => ({ ...stats, total: 0 }) })
    renderWithProviders(<StatsPage />)
    expect(await screen.findByText('No data yet')).toBeInTheDocument()
  })
})
