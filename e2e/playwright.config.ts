import { defineConfig, devices } from '@playwright/test'

// The app must already be running: `docker compose up` (port 3000, the default here), or the
// two development servers with E2E_BASE_URL=http://localhost:5173.
export default defineConfig({
  testDir: './tests',
  fullyParallel: true, // every test registers its own user, so they cannot disturb each other
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  timeout: 30_000,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    ...devices['Desktop Chrome'],
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:3000',
    // For example "msedge" or "chrome": use an installed browser instead of Playwright's own.
    channel: process.env.E2E_CHANNEL,
    locale: 'en-US',
    trace: 'on-first-retry',
  },
})
