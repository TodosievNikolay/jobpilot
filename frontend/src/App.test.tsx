import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { App } from './App'
import { errorResponse, mockApi } from './test/mockApi'
import { renderWithProviders } from './test/render'

afterEach(() => vi.unstubAllGlobals())

const me = { id: 1, email: 'a@b.co', full_name: 'Alice', skills: [], about: '', created_at: '2026-01-01T00:00:00Z' }
const noVacancies = { items: [], total: 0, page: 1, page_size: 200, pages: 0 }

describe('App', () => {
  it('asks strangers to sign in', async () => {
    mockApi({})
    renderWithProviders(<App />)
    expect(await screen.findByRole('tab', { name: 'Sign in' })).toBeInTheDocument()
  })

  it('asks to sign in again when the session has expired', async () => {
    localStorage.setItem('jobpilot.token', 'expired')
    mockApi({ 'GET /auth/me': () => errorResponse(401, 'Invalid or expired token') })
    renderWithProviders(<App />)
    expect(await screen.findByRole('tab', { name: 'Sign in' })).toBeInTheDocument()
    expect(localStorage.getItem('jobpilot.token')).toBeNull()
  })

  it('does not take a server that is down for the end of the session', async () => {
    localStorage.setItem('jobpilot.token', 'tok')
    const answers: unknown[] = [errorResponse(502, 'Bad Gateway'), me]
    mockApi({
      'GET /auth/me': () => answers.shift(),
      'GET /vacancies': () => noVacancies,
      'GET /vacancies/reminders': () => [],
    })
    renderWithProviders(<App />)

    expect(await screen.findByRole('alert')).toHaveTextContent('Bad Gateway')
    expect(screen.queryByRole('tab', { name: 'Sign in' })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))

    expect(await screen.findByText('No vacancies yet')).toBeInTheDocument()
  })
})
