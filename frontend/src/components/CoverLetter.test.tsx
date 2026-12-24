import { act, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { User, VacancyDetail } from '../lib/types'
import { errorResponse, mockApi, sse, streamedResponse } from '../test/mockApi'
import { renderWithProviders } from '../test/render'
import { VacancyDialog } from './VacancyDialog'

afterEach(() => vi.unstubAllGlobals())
beforeEach(() => localStorage.setItem('jobpilot.token', 'tok'))

const me: User = {
  id: 1, email: 'a@b.co', full_name: 'Alice', skills: ['Python'], about: 'I like APIs.', created_at: '2026-01-01T00:00:00Z',
}

const stored: VacancyDetail = {
  id: 1,
  title: 'Python Developer',
  company: 'Acme',
  location: null,
  url: null,
  description: 'Шукаємо Python розробника, який любить тести.',
  notes: '',
  cover_letter: '',
  status: 'wishlist',
  remote: false,
  salary_min: null,
  salary_max: null,
  currency: 'USD',
  applied_at: null,
  follow_up_at: null,
  match_score: null,
  analysis: null,
  created_at: '2026-12-01T00:00:00Z',
  updated_at: '2026-12-01T00:00:00Z',
  history: [],
}

type Stream = ReturnType<typeof streamedResponse>

/** Opens the dialog for a stored vacancy; `stream()` is the letter being written. */
async function openDialog(vacancy: Partial<VacancyDetail> = {}, user: Partial<User> = {}) {
  const streams: Stream[] = []
  const signals: (AbortSignal | null | undefined)[] = []
  const api = mockApi({
    'GET /auth/me': () => ({ ...me, ...user }),
    'GET /vacancies/1': () => ({ ...stored, ...vacancy }),
    'PATCH /vacancies/1': ({ body }) => ({ ...stored, ...vacancy, ...(body as object) }),
    'POST /ai/cover-letter': ({ signal }) => {
      const stream = streamedResponse(signal)
      streams.push(stream)
      signals.push(signal)
      return stream.response
    },
  })
  const onClose = vi.fn()
  const view = renderWithProviders(<VacancyDialog vacancyId={1} onClose={onClose} />)
  await userEvent.click(await screen.findByText('Cover letter'))
  const section = screen.getByText('Cover letter').closest('details') as HTMLElement
  return {
    ...api,
    ...view,
    onClose,
    signals,
    stream: () => streams.at(-1) as Stream,
    letter: within(section),
    text: () => within(section).getByLabelText<HTMLTextAreaElement>('Cover letter text'),
  }
}

/** Sends to the stream and lets React catch up. */
const during = (action: () => void) =>
  act(async () => {
    action()
    await new Promise((resolve) => setTimeout(resolve, 0))
  })

describe('cover letter', () => {
  it('appears as it is written, and is saved with the vacancy', async () => {
    const d = await openDialog()
    await userEvent.click(d.letter.getByRole('button', { name: 'Write a letter' }))

    expect(d.calls.find((c) => c.path === '/ai/cover-letter')?.body).toEqual({
      title: 'Python Developer',
      company: 'Acme',
      description: stored.description,
      language: 'uk', // the language of the posting
    })
    await during(() => d.stream().send(sse('delta', { text: 'Добрий ' })))
    expect(d.text()).toHaveValue('Добрий ')
    expect(d.text()).toHaveAttribute('readonly')
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled() // not half a letter

    await during(() => d.stream().send(sse('delta', { text: 'день!' }) + sse('done', { provider: 'template' })))
    expect(d.text()).toHaveValue('Добрий день!')
    expect(d.letter.getByRole('status')).toHaveTextContent('from a template')

    await userEvent.type(d.text(), ' :)')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await vi.waitFor(() => expect(d.onClose).toHaveBeenCalled())
    expect(d.calls.find((c) => c.method === 'PATCH')?.body).toMatchObject({ cover_letter: 'Добрий день! :)' })
  })

  it('starts over when the server says so', async () => {
    const d = await openDialog()
    await userEvent.click(d.letter.getByRole('button', { name: 'Write a letter' }))
    await during(() => d.stream().send(sse('delta', { text: 'Dear te' }) + sse('restart', {})))
    expect(d.text()).toHaveValue('')

    await during(() =>
      d.stream().send(sse('delta', { text: 'Hello' }) + sse('done', { provider: 'template-fallback' })),
    )
    expect(d.text()).toHaveValue('Hello')
    expect(d.letter.getByRole('status')).toHaveTextContent('AI service was unavailable')
  })

  it('can be stopped, and the letter from before can be brought back', async () => {
    const d = await openDialog({ cover_letter: 'My own letter' })
    await userEvent.selectOptions(d.letter.getByLabelText('Language'), 'pl')
    await userEvent.click(d.letter.getByRole('button', { name: 'Write again' }))
    expect(d.calls.find((c) => c.path === '/ai/cover-letter')?.body).toMatchObject({ language: 'pl' })
    await during(() => d.stream().send(sse('delta', { text: 'Dzień' })))

    await userEvent.click(d.letter.getByRole('button', { name: 'Stop' }))

    expect(await d.letter.findByRole('button', { name: 'Write again' })).toBeEnabled()
    expect(d.signals[0]?.aborted).toBe(true)
    expect(d.text()).toHaveValue('Dzień')
    expect(d.letter.queryByRole('alert')).not.toBeInTheDocument() // stopping is not an error

    await userEvent.click(d.letter.getByRole('button', { name: 'Restore the previous one' }))
    expect(d.text()).toHaveValue('My own letter')
    expect(d.letter.queryByRole('button', { name: /Restore/ })).not.toBeInTheDocument()
  })

  it('hangs up when the dialog is closed', async () => {
    const d = await openDialog()
    await userEvent.click(d.letter.getByRole('button', { name: 'Write a letter' }))
    expect(d.signals[0]?.aborted).toBe(false)
    d.unmount()
    expect(d.signals[0]?.aborted).toBe(true)
  })

  it.each([
    ['the stream just ends', (stream: Stream) => stream.close()],
    ['the network fails', (stream: Stream) => stream.fail()],
  ])('reports a lost connection when %s', async (_name, breakOff) => {
    const d = await openDialog()
    await userEvent.click(d.letter.getByRole('button', { name: 'Write a letter' }))
    await during(() => d.stream().send(sse('delta', { text: 'Hello' })))
    await during(() => breakOff(d.stream()))

    expect(await d.letter.findByRole('alert')).toHaveTextContent('connection was lost')
    expect(d.text()).toHaveValue('Hello') // what arrived is still there
    expect(d.text()).not.toHaveAttribute('readonly')
  })

  it('shows why the server refused', async () => {
    const d = await openDialog()
    d.fetchMock.mockResolvedValueOnce(errorResponse(429, 'Too many AI requests, please wait a minute'))
    await userEvent.click(d.letter.getByRole('button', { name: 'Write a letter' }))
    expect(await d.letter.findByRole('alert')).toHaveTextContent('Too many AI requests')
  })

  it('copies the letter', async () => {
    const d = await openDialog({ cover_letter: 'My own letter' })
    const writeText = vi.fn().mockResolvedValueOnce(undefined)
    vi.stubGlobal('navigator', Object.create(navigator, { clipboard: { value: { writeText } } }))
    await userEvent.click(d.letter.getByRole('button', { name: 'Copy' }))
    expect(writeText).toHaveBeenCalledWith('My own letter')
    expect(await d.letter.findByRole('button', { name: 'Copied' })).toBeInTheDocument()

    writeText.mockRejectedValueOnce(new Error('denied'))
    await userEvent.click(d.letter.getByRole('button', { name: 'Copied' }))
    expect(await d.letter.findByRole('alert')).toHaveTextContent('did not allow copying')
  })

  it('points to the profile only when it says nothing about the user', async () => {
    const d = await openDialog({}, { about: '' })
    expect(await d.letter.findByText(/only uses facts from your profile/)).toBeInTheDocument()
    d.unmount()
    const filled = await openDialog()
    expect(filled.letter.queryByText(/only uses facts from your profile/)).not.toBeInTheDocument()
  })

  it('needs a title and a company', async () => {
    mockApi({ 'GET /auth/me': () => me })
    renderWithProviders(<VacancyDialog vacancyId={null} onClose={vi.fn()} />)
    await userEvent.click(screen.getByText('Cover letter'))
    const button = screen.getByRole('button', { name: 'Write a letter' })
    expect(button).toBeDisabled()

    await userEvent.type(screen.getByLabelText('Title'), 'Dev')
    await userEvent.type(screen.getByLabelText('Company'), 'Acme')
    expect(button).toBeEnabled()
  })
})
