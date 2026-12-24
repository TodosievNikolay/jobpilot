import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { defineConfig } from '@playwright/test'
import base from './playwright.config'

// Runs the tests without Docker: starts the API on a throwaway SQLite database and the Vite
// development server, and stops both at the end. Needs backend/.venv and frontend/node_modules.
const backend = resolve(import.meta.dirname, '../backend')
const python =
  process.env.PYTHON ??
  join(backend, process.platform === 'win32' ? '.venv/Scripts/python.exe' : '.venv/bin/python')
// The configuration is loaded again in every worker; only the first load may pick the name.
const database = (process.env.E2E_DATABASE ??= join(tmpdir(), `jobpilot-e2e-${Date.now()}.db`))

export default defineConfig(base, {
  use: { baseURL: 'http://localhost:5173' },
  webServer: [
    {
      command: `"${python}" -m alembic upgrade head && "${python}" -m uvicorn app.main:create_app --factory`,
      cwd: backend,
      url: 'http://127.0.0.1:8000/api/health',
      env: {
        DATABASE_URL: `sqlite+aiosqlite:///${database.replaceAll('\\', '/')}`,
        SECRET_KEY: 'only-for-local-end-to-end-tests-0123456789',
        ANTHROPIC_API_KEY: '', // the tests expect the offline answers, and must not cost money
      },
    },
    {
      command: 'npm run dev -- --strictPort',
      cwd: resolve(import.meta.dirname, '../frontend'),
      url: 'http://localhost:5173',
    },
  ],
})
