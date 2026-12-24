import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { errorResponse, mockApi } from '../test/mockApi'
import { renderWithProviders } from '../test/render'
import { LoginPage } from './LoginPage'

afterEach(() => vi.unstubAllGlobals())

const user = { id: 1, email: 'a@b.co', full_name: 'Alice', skills: [], about: '', created_at: '2026-01-01T00:00:00Z' }

function renderLogin() {
  return renderWithProviders(
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/" element={<p>Board page</p>} />
    </Routes>,
    { route: '/login' },
  )
}

describe('LoginPage', () => {
  it('signs in and goes to the board', async () => {
    const { calls } = mockApi({
      'POST /auth/login': () => ({ access_token: 'tok' }),
      'GET /auth/me': () => user,
    })
    renderLogin()

    await userEvent.type(screen.getByLabelText('Email'), 'a@b.co')
    await userEvent.type(screen.getByLabelText('Password'), 'password123')
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }))

    expect(await screen.findByText('Board page')).toBeInTheDocument()
    expect(calls[0]).toMatchObject({
      method: 'POST',
      path: '/auth/login',
      body: { username: 'a@b.co', password: 'password123' },
    })
    expect(localStorage.getItem('jobpilot.token')).toBe('tok')
  })

  it('shows the server error and stays on the page', async () => {
    mockApi({ 'POST /auth/login': () => errorResponse(401, 'Incorrect email or password') })
    renderLogin()

    await userEvent.type(screen.getByLabelText('Email'), 'a@b.co')
    await userEvent.type(screen.getByLabelText('Password'), 'wrong-password')
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Incorrect email or password')
    expect(screen.queryByText('Board page')).not.toBeInTheDocument()
    expect(localStorage.getItem('jobpilot.token')).toBeNull()
  })

  it('creates an account, then signs in with it', async () => {
    const { calls } = mockApi({
      'POST /auth/register': () => user,
      'POST /auth/login': () => ({ access_token: 'tok' }),
      'GET /auth/me': () => user,
    })
    renderLogin()

    await userEvent.click(screen.getByRole('tab', { name: 'Create account' }))
    await userEvent.type(screen.getByLabelText('Name'), 'Alice')
    await userEvent.type(screen.getByLabelText('Email'), 'a@b.co')
    await userEvent.type(screen.getByLabelText('Password'), 'password123')
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }))

    expect(await screen.findByText('Board page')).toBeInTheDocument()
    expect(calls.map((c) => `${c.method} ${c.path}`).slice(0, 2)).toEqual([
      'POST /auth/register',
      'POST /auth/login',
    ])
    expect(calls[0]?.body).toMatchObject({ email: 'a@b.co', full_name: 'Alice' })
  })

  it('clears an old error when switching tabs', async () => {
    mockApi({ 'POST /auth/login': () => errorResponse(401, 'Incorrect email or password') })
    renderLogin()
    await userEvent.type(screen.getByLabelText('Email'), 'a@b.co')
    await userEvent.type(screen.getByLabelText('Password'), 'wrong-password')
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    await screen.findByRole('alert')

    await userEvent.click(screen.getByRole('tab', { name: 'Create account' }))

    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument())
  })
})
