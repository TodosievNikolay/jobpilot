import { readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import { addVacancy, card, column, createAccount, POSTING, signIn, statusField } from './support'

test('a new user adds a vacancy, sees the match and gets a reminder after applying', async ({ page }) => {
  await page.goto('/')
  await expect(page).toHaveURL(/\/login$/) // the board is not for strangers

  await page.getByRole('tab', { name: 'Create account' }).click()
  await page.getByLabel('Name').fill('Alice Example')
  await page.getByLabel('Email').fill(`e2e-${crypto.randomUUID()}@example.com`)
  await page.getByLabel('Password').fill('correct horse battery')
  await page.getByRole('button', { name: 'Create account' }).click()
  await expect(page.getByText('No vacancies yet')).toBeVisible()

  await page.getByRole('link', { name: 'Profile' }).click()
  for (const skill of ['Python', 'PostgreSQL']) {
    await page.getByLabel('Add a skill').fill(skill)
    await page.getByLabel('Add a skill').press('Enter')
  }
  await page.getByRole('button', { name: 'Save profile' }).click()
  await expect(page.getByText('Saved.', { exact: true })).toBeVisible()

  await page.getByRole('link', { name: 'Board' }).click()
  await page.getByRole('button', { name: '+ Add vacancy' }).click()
  await page.getByLabel('Title').fill('Python Developer')
  await page.getByLabel('Company').fill('Acme')
  await page.getByLabel('Job description').fill(POSTING)
  await page.getByRole('button', { name: 'Save and analyze' }).click()
  // Python and PostgreSQL out of four required skills (2 points each) and one optional (1 point)
  await expect(page.getByRole('dialog').getByLabel('Match score 44 out of 100')).toBeVisible()
  await statusField(page).selectOption('applied')
  await page.getByRole('button', { name: 'Save', exact: true }).click()

  await expect(column(page, 'Applied').getByText('Python Developer')).toBeVisible()
  await expect(card(page, 'Python Developer').getByText('Follow up in 7d')).toBeVisible()

  // Learning Docker changes the score, without analysing anything again.
  await page.getByRole('link', { name: 'Profile' }).click()
  await page.getByRole('button', { name: '+ Docker' }).click()
  await page.getByRole('button', { name: 'Save profile' }).click()
  await expect(page.getByText('Saved.', { exact: true })).toBeVisible()
  await page.getByRole('link', { name: 'Board' }).click()
  await expect(card(page, 'Python Developer').getByLabel('Match score 67 out of 100')).toBeVisible()
})

test('a posting from the Analyze page is saved with its score', async ({ page, request }) => {
  await signIn(page, await createAccount(request, { skills: ['Python', 'PostgreSQL'] }))
  await page.getByRole('link', { name: 'Analyze' }).click()
  await page.getByLabel('Job description').fill(POSTING)
  await page.getByRole('button', { name: 'Analyze', exact: true }).click()
  await page.getByRole('button', { name: 'Save to the board' }).click()

  await page.getByLabel('Title').fill('Python Developer')
  await page.getByLabel('Company').fill('Acme')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await page.getByRole('link', { name: 'Open the board' }).click()

  await expect(card(page, 'Python Developer').getByLabel('Match score 44 out of 100')).toBeVisible()
})

test('closing a vacancy does not throw away what was typed', async ({ page, request }) => {
  const account = await createAccount(request)
  await addVacancy(request, account, { title: 'Backend Engineer', company: 'Globex' })
  await signIn(page, account)
  await page.getByRole('button', { name: 'Backend Engineer' }).click()
  const notes = page.getByRole('dialog').getByLabel('Notes')
  await notes.fill('Call Anna on Monday')

  await page.keyboard.press('Escape')
  await expect(page.getByRole('alertdialog')).toBeVisible()
  await page.keyboard.press('Enter') // "Keep editing" has the focus
  await expect(page.getByRole('alertdialog')).toBeHidden()
  await expect(notes).toHaveValue('Call Anna on Monday')

  await page.mouse.click(5, 300) // next to the dialog
  await page.getByRole('button', { name: 'Discard changes' }).click()
  await expect(page.getByRole('dialog')).toBeHidden()
})

test('dragging a card with the mouse moves it for good', async ({ page, request }) => {
  const account = await createAccount(request)
  await addVacancy(request, account, { title: 'Backend Engineer', company: 'Globex' })
  await signIn(page, account)

  // Open and close it first: the dialog must not remember the old status.
  await page.getByRole('button', { name: 'Backend Engineer' }).click()
  await expect(statusField(page)).toHaveValue('wishlist')
  await page.keyboard.press('Escape')

  await card(page, 'Backend Engineer').dragTo(column(page, 'Interview'))
  await expect(column(page, 'Interview').getByText('Backend Engineer')).toBeVisible()
  await expect(column(page, 'Wishlist').getByText('Backend Engineer')).toBeHidden()

  await page.getByRole('button', { name: 'Backend Engineer' }).click()
  await expect(statusField(page)).toHaveValue('interview')
  await page.getByRole('button', { name: 'Save' }).click()

  await page.reload()
  await expect(column(page, 'Interview').getByText('Backend Engineer')).toBeVisible()
})

test('a cover letter is drafted from the profile, edited and kept', async ({ page, request }) => {
  const account = await createAccount(request, {
    full_name: 'Alice Example',
    skills: ['Python', 'Docker'],
    about: 'I built a booking service for a small hotel.',
  })
  await addVacancy(request, account, { title: 'Python Developer', company: 'Acme', description: POSTING })
  await signIn(page, account)

  await page.getByRole('button', { name: 'Python Developer' }).click()
  await page.getByText('Cover letter', { exact: true }).click()
  await page.getByRole('button', { name: 'Write a letter' }).click()

  const letter = page.getByLabel('Cover letter text')
  await expect(page.getByRole('button', { name: 'Write again' })).toBeVisible()
  await expect(letter).toHaveValue(/Acme[^]*booking service[^]*Alice Example$/)

  await letter.fill('Hello Acme, this is my own version.')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('dialog')).toBeHidden()

  await page.reload()
  await page.getByRole('button', { name: 'Python Developer' }).click()
  await expect(letter).toHaveValue('Hello Acme, this is my own version.')
})

test('the board can be downloaded as CSV', async ({ page, request }) => {
  const account = await createAccount(request)
  await addVacancy(request, account, { title: 'Розробник Python', company: '=Acme', status: 'applied' })
  await signIn(page, account)

  const downloading = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Export CSV' }).click()
  const download = await downloading

  expect(download.suggestedFilename()).toBe('jobpilot-vacancies.csv')
  const csv = await readFile(await download.path(), 'utf8')
  expect(csv).toContain('Розробник Python')
  expect(csv).toContain("'=Acme") // not a formula
})

test('one user cannot see the vacancies of another', async ({ page, request }) => {
  const alice = await createAccount(request)
  const id = await addVacancy(request, alice, { title: 'Secret role', company: 'Acme' })
  const bob = await createAccount(request)

  await signIn(page, bob)
  await expect(page.getByText('No vacancies yet')).toBeVisible()
  expect((await request.get(`/api/vacancies/${id}`, { headers: bob.headers })).status()).toBe(404)
})
