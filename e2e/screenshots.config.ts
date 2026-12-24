import { defineConfig } from '@playwright/test'
import local from './local.config'

// `npm run screenshots`: retakes the pictures in the README with invented data.
export default defineConfig(local, {
  testDir: './screenshots',
  use: {
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 1.5,
    colorScheme: 'light',
  },
})
