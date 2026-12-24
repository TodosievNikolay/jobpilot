import { resolve } from 'node:path'
import { expect, test } from '@playwright/test'
import { addVacancy, createAccount, signIn } from '../tests/support'

const file = (name: string) => resolve(import.meta.dirname, '../../docs', name)

const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)

const FULL_STACK = `Python Full-Stack Developer
We're looking for a developer with 1-2 years of experience to build web applications.
What we're looking for
* Python, FastAPI or Django
* REST APIs and PostgreSQL
* TypeScript and React
* Git, unit testing and Docker
Nice to have
* Redis
* AWS
* CI/CD`

const VACANCIES = [
  { title: 'Python Full-Stack Developer', company: 'Northwind Labs', description: FULL_STACK, remote: true, salary_min: 1000, salary_max: 3000 },
  { title: 'Junior Data Engineer', company: 'Riverbed Data', description: 'Requirements\n* Python\n* SQL\n* Airflow\n* Kafka', location: 'Gdańsk', salary_min: 1400, salary_max: 2200 },
  { title: 'Backend Developer', company: 'Paper Kite', description: 'Requirements\n* Python\n* FastAPI\n* PostgreSQL\n* Docker\nNice to have\n* Kubernetes', status: 'applied', remote: true, follow_up_at: inDays(0) },
  { title: 'Django Developer', company: 'Bluebird Travel', description: 'Requirements\n* Python\n* Django\n* PostgreSQL\n* Redis', status: 'applied', location: 'Kraków', follow_up_at: inDays(5) },
  { title: 'API Engineer', company: 'Lantern Pay', description: 'Requirements\n* Python\n* FastAPI\n* REST API\n* Git\nNice to have\n* AWS', status: 'interview', remote: true, salary_min: 1800, salary_max: 2600, follow_up_at: inDays(2) },
  { title: 'Python Developer', company: 'Meadow Health', description: 'Requirements\n* Python\n* PostgreSQL\n* Docker\n* React', status: 'offer', remote: true, salary_min: 2000, salary_max: 2500 },
  { title: 'Automation Engineer', company: 'Copperline', description: 'Requirements\n* Python\n* Terraform\n* Kubernetes\n* AWS', status: 'rejected' },
]

test('README pictures', async ({ page, request }) => {
  const account = await createAccount(request, {
    full_name: 'Alice Example',
    skills: ['Python', 'FastAPI', 'PostgreSQL', 'REST API', 'Docker', 'Git', 'TypeScript', 'React'],
    about: 'I built a booking service for a small hotel with FastAPI and React, from the database schema to the deployment, and I have looked after it ever since.',
  })
  for (const vacancy of VACANCIES) {
    const id = await addVacancy(request, account, vacancy)
    const analysed = await request.post(`/api/vacancies/${id}/analyze`, { headers: account.headers })
    expect(analysed.ok()).toBe(true)
  }

  await signIn(page, account)
  await expect(page.getByRole('region', { name: 'Follow-ups' })).toBeVisible()
  await page.screenshot({ path: file('board.png') })

  await page.getByRole('button', { name: 'Python Full-Stack Developer' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByText('Cover letter', { exact: true }).click()
  await dialog.getByRole('button', { name: 'Write a letter' }).click()
  await expect(dialog.getByRole('button', { name: 'Write again' })).toBeVisible()
  await dialog.getByRole('region', { name: 'AI analysis' }).evaluate((e) => e.scrollIntoView({ block: 'start' }))
  await page.screenshot({ path: file('vacancy.png') })
  await page.keyboard.press('Escape')

  await page.getByRole('link', { name: 'Stats' }).click()
  await expect(page.getByRole('heading', { name: 'Statistics' })).toBeVisible()
  await page.screenshot({ path: file('stats.png') })
})
