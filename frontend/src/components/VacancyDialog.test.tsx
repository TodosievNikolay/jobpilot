import { fireEvent, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { StrictMode, useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Analysis, VacancyDetail } from '../lib/types'
import { errorResponse, mockApi } from '../test/mockApi'
import { renderWithProviders } from '../test/render'
import { VacancyDialog } from './VacancyDialog'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})
beforeEach(() => localStorage.setItem('jobpilot.token', 'tok'))

const analysis: Analysis = {
  required_skills: ['Python'], nice_to_have_skills: [], seniority: 'junior', min_years_experience: null,
  summary: 'Junior-level role.', provider: 'heuristic', matched_skills: ['Python'], missing_skills: [],
  match_score: 100, analyzed_at: '2026-12-27T10:00:00Z',
}

const vacancy: VacancyDetail = {
  id: 1, title: 'Python Developer', company: 'Acme', location: 'Wrocław ', url: null, description: 'We need Python.',
  notes: '', cover_letter: '', status: 'wishlist', remote: false, salary_min: 1000, salary_max: null, currency: 'USD',
  applied_at: null, follow_up_at: null, match_score: null, analysis: null, history: [],
  created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z',
}

/** A page with a button that opens the dialog, like the board. */
function Page({ id }: { id: number | null }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open
      </button>
      {open && <VacancyDialog vacancyId={id} onClose={() => setOpen(false)} />}
    </>
  )
}

/** `answers` overrides what the server says to an analysis. */
async function openDialog(id: number | null = 1, analyses: (() => unknown)[] = []) {
  let stored = vacancy
  const api = mockApi({
    'GET /auth/me': () => ({ id: 1, email: 'a@b.co', full_name: '', skills: [], about: '', created_at: '' }),
    'GET /vacancies/1': () => stored,
    'POST /vacancies': ({ body }) => (stored = { ...vacancy, ...(body as Partial<VacancyDetail>) }),
    'PATCH /vacancies/1': ({ body }) => (stored = { ...stored, ...(body as Partial<VacancyDetail>) }),
    'POST /vacancies/1/analyze': () => (analyses.shift() ?? (() => analysis))(),
  })
  renderWithProviders(<StrictMode><Page id={id} /></StrictMode>) // as in main.tsx
  await userEvent.click(screen.getByRole('button', { name: 'Open' }))
  await screen.findByLabelText('Title')
  const writes = () => api.calls.filter((c) => c.method !== 'GET').map((c) => `${c.method} ${c.path}`)
  return { ...api, writes, dialog: within(screen.getByRole('dialog')) }
}

const isOpen = () => screen.queryByRole('dialog') !== null
const question = () => screen.queryByRole('alertdialog', { name: 'Close without saving?' })

describe('closing with unsaved changes', () => {
  /** jsdom has no layout: pretend that the overlay is 1000px wide with a 15px scroll bar. */
  const clickOverlay = (clientX: number) => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(985)
    fireEvent.mouseDown(document.querySelector('.overlay') as HTMLElement, { clientX })
  }

  it.each([
    ['Escape', () => userEvent.keyboard('{Escape}')],
    ['the close button', () => userEvent.click(screen.getByRole('button', { name: 'Close' }))],
    ['a click outside', () => clickOverlay(10)],
  ])('asks first after %s, and keeps the text', async (_name, close) => {
    const { dialog } = await openDialog()
    await userEvent.type(dialog.getByLabelText('Notes'), 'Call Anna')

    await close()

    expect(question()).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Keep editing' }))
    expect(question()).not.toBeInTheDocument()
    expect(dialog.getByLabelText('Notes')).toHaveValue('Call Anna')

    await close()
    await userEvent.click(screen.getByRole('button', { name: 'Discard changes' }))
    expect(isOpen()).toBe(false)
  })

  it('takes Escape as an answer to the question only', async () => {
    const { dialog } = await openDialog()
    await userEvent.type(dialog.getByLabelText('Notes'), 'Call Anna')
    await userEvent.keyboard('{Escape}{Escape}')
    expect(question()).not.toBeInTheDocument()
    expect(isOpen()).toBe(true)
  })

  it.each([1, null])('just closes when nothing was changed (vacancy: %s)', async (id) => {
    const { dialog } = await openDialog(id)
    await userEvent.type(dialog.getByLabelText('Notes'), 'x')
    await userEvent.clear(dialog.getByLabelText('Notes'))
    await userEvent.keyboard('{Escape}')
    expect(isOpen()).toBe(false)
  })

  it('does not take the scroll bar for a click outside', async () => {
    await openDialog()
    clickOverlay(990)
    expect(isOpen()).toBe(true)
    clickOverlay(10)
    expect(isOpen()).toBe(false)
  })

  it('counts what was saved for an analysis as saved', async () => {
    const { dialog } = await openDialog()
    await userEvent.type(dialog.getByLabelText('Company'), ' Ltd ')
    await userEvent.click(dialog.getByRole('button', { name: 'Analyze with AI' }))
    await dialog.findByRole('img', { name: 'Match score 100 out of 100' })
    await userEvent.keyboard('{Escape}')
    expect(isOpen()).toBe(false)
  })

  it('lets the browser ask before the page is left', async () => {
    const { dialog } = await openDialog()
    const leave = () => !fireEvent(window, new Event('beforeunload', { cancelable: true }))
    expect(leave()).toBe(false)
    await userEvent.type(dialog.getByLabelText('Notes'), 'Call Anna')
    expect(leave()).toBe(true)
    await userEvent.click(dialog.getByRole('button', { name: 'Save' }))
    await vi.waitFor(() => expect(isOpen()).toBe(false))
    expect(leave()).toBe(false)
  })
})

describe('keyboard focus', () => {
  it('goes into the dialog, stays there, and comes back', async () => {
    const { dialog } = await openDialog()
    expect(screen.getByRole('dialog')).toHaveFocus()

    await userEvent.tab({ shift: true })
    expect(dialog.getByRole('button', { name: 'Save' })).toHaveFocus()
    await userEvent.tab()
    expect(dialog.getByRole('button', { name: 'Close' })).toHaveFocus()

    await userEvent.keyboard('{Escape}')
    expect(screen.getByRole('button', { name: 'Open' })).toHaveFocus()
  })

  it('starts in the title of a new vacancy, and returns from the question', async () => {
    const { dialog } = await openDialog(null)
    expect(dialog.getByLabelText('Title')).toHaveFocus()
    await userEvent.keyboard('Dev{Escape}')
    expect(screen.getByRole('button', { name: 'Keep editing' })).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    expect(dialog.getByLabelText('Title')).toHaveFocus()
  })
})

describe('analysing a new vacancy', () => {
  async function fillIn(dialog: ReturnType<typeof within>) {
    await userEvent.type(dialog.getByLabelText('Title'), 'Python Developer')
    await userEvent.type(dialog.getByLabelText('Company'), 'Acme')
  }

  it('saves it first, and only once', async () => {
    const { dialog, writes } = await openDialog(null)
    await userEvent.type(dialog.getByLabelText('Job description'), 'We need Python.')
    const button = dialog.getByRole('button', { name: 'Save and analyze' })
    await userEvent.click(button)
    expect(writes()).toEqual([]) // a title and a company are needed

    await fillIn(dialog)
    await userEvent.click(button)
    expect(await dialog.findByRole('img', { name: 'Match score 100 out of 100' })).toBeInTheDocument()
    expect(screen.getByRole('dialog', { name: 'Vacancy' })).toBeInTheDocument() // not a new one any more

    await userEvent.type(dialog.getByLabelText('Notes'), 'Call Anna')
    await userEvent.click(dialog.getByRole('button', { name: 'Save' }))
    await vi.waitFor(() => expect(isOpen()).toBe(false))
    expect(writes()).toEqual(['POST /vacancies', 'POST /vacancies/1/analyze', 'PATCH /vacancies/1'])
  })

  it('does not create it again when the analysis failed', async () => {
    const { dialog, writes } = await openDialog(null, [() => errorResponse(429, 'Too many AI requests')])
    await fillIn(dialog)
    await userEvent.type(dialog.getByLabelText('Job description'), 'We need Python.')
    await userEvent.click(dialog.getByRole('button', { name: 'Save and analyze' }))
    expect(await dialog.findByRole('alert')).toHaveTextContent('Too many AI requests')

    await userEvent.click(dialog.getByRole('button', { name: 'Analyze with AI' }))
    expect(await dialog.findByRole('img', { name: 'Match score 100 out of 100' })).toBeInTheDocument()
    expect(dialog.queryByRole('alert')).not.toBeInTheDocument()
    expect(writes().filter((w) => w === 'POST /vacancies')).toHaveLength(1)
  })
})
