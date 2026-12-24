import { randomUUID } from 'node:crypto'
import { expect, type APIRequestContext, type Locator, type Page } from '@playwright/test'

export const POSTING = `Python Developer
What we're looking for
* Python and FastAPI
* PostgreSQL
* Docker
Nice to have
* Redis`

interface Profile {
  full_name?: string
  skills?: string[]
  about?: string
}

export interface Account {
  email: string
  password: string
  headers: { Authorization: string }
}

/** Creates a user through the API; what a test is not about does not need the interface. */
export async function createAccount(request: APIRequestContext, profile: Profile = {}): Promise<Account> {
  const email = `e2e-${randomUUID()}@example.com`
  const password = `e2e-${randomUUID()}`
  const registered = await request.post('/api/auth/register', { data: { email, password } })
  expect(registered.status()).toBe(201)
  const login = await request.post('/api/auth/login', { form: { username: email, password } })
  const { access_token } = (await login.json()) as { access_token: string }
  const headers = { Authorization: `Bearer ${access_token}` }
  const saved = await request.patch('/api/auth/me', { headers, data: profile })
  expect(saved.ok()).toBe(true)
  return { email, password, headers }
}

export async function addVacancy(request: APIRequestContext, account: Account, data: object): Promise<number> {
  const response = await request.post('/api/vacancies', { headers: account.headers, data })
  expect(response.status()).toBe(201)
  return ((await response.json()) as { id: number }).id
}

export async function signIn(page: Page, account: Account): Promise<void> {
  await page.goto('/login')
  await page.getByLabel('Email').fill(account.email)
  await page.getByLabel('Password').fill(account.password)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('region', { name: 'Wishlist' })).toBeVisible()
}

export const column = (page: Page, name: string): Locator => page.getByRole('region', { name, exact: true })

export const card = (page: Page, title: string): Locator =>
  page.getByRole('listitem').filter({ has: page.getByRole('button', { name: title, exact: true }) })

/** In the open dialog; the cards have status fields of their own. */
export const statusField = (page: Page): Locator =>
  page.getByRole('dialog').getByRole('combobox', { name: 'Status' })
