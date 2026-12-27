import { expect, test } from '@playwright/test'
import { addVacancy, createAccount, signIn } from './support'

test('a new password signs out the other devices, but not this one', async ({ page, request, browser }) => {
  const account = await createAccount(request)
  const elsewhere = await (await browser.newContext()).newPage()
  await signIn(elsewhere, account)
  await signIn(page, account)

  await page.getByRole('link', { name: 'Profile' }).click()
  await page.getByText('Change password', { exact: true }).first().click()
  await page.getByLabel('Current password').fill(account.password)
  await page.getByLabel('New password').fill('a completely new one')
  await page.getByRole('button', { name: 'Change password' }).click()
  await expect(page.getByText('Password changed.')).toBeVisible()

  await page.reload()
  await expect(page.getByRole('heading', { name: 'Profile' })).toBeVisible()
  await elsewhere.reload()
  await expect(elsewhere).toHaveURL(/\/login$/)
  await signIn(elsewhere, { ...account, password: 'a completely new one' })
  await elsewhere.context().close()
})

test('a deleted account is gone', async ({ page, request }) => {
  const account = await createAccount(request)
  await addVacancy(request, account, { title: 'Backend Engineer', company: 'Globex' })
  await signIn(page, account)

  await page.getByRole('link', { name: 'Profile' }).click()
  await page.getByText('Delete account', { exact: true }).click()
  await page.getByLabel('Your password').fill(account.password)
  await page.getByRole('button', { name: 'Delete my account for good' }).click()
  await expect(page).toHaveURL(/\/login$/)

  await page.getByLabel('Email').fill(account.email)
  await page.getByLabel('Password').fill(account.password)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('alert')).toHaveText('Incorrect email or password')
})

test('guessing a password is stopped', async ({ page, request }) => {
  const account = await createAccount(request)
  const guess = (n: number) =>
    request.post('/api/auth/login', { form: { username: account.email, password: `guess-${n}` } })
  for (let n = 0; n < 10; n++) expect((await guess(n)).status()).toBe(401)

  await page.goto('/login')
  await page.getByLabel('Email').fill(account.email)
  await page.getByLabel('Password').fill(account.password)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('alert')).toContainText('Too many attempts')
})
