# JobPilot

A job-search tracker with AI-assisted vacancy analysis. Paste a posting, see which skills it asks for,
how well they match your profile and what to learn next. Move vacancies across a kanban board and watch
your funnel in the statistics.

![The board with vacancies in five columns and the follow-up reminders](docs/board.png)

**Stack:** Python 3.12 · FastAPI · SQLAlchemy 2 (async) · PostgreSQL · Redis · Alembic · React 19 · TypeScript · Vite · Playwright · Docker · GitHub Actions · Claude API

## Features

- **Kanban board** (Wishlist → Applied → Interview → Offer → Rejected) with drag & drop, search and filters.
- **Vacancy analysis.** Extracts required and nice-to-have skills, seniority and years of experience from the
  posting, compares them with your skills and computes a match score (required skills weigh twice as much).
  - With `ANTHROPIC_API_KEY` set, Claude does the extraction through structured outputs (JSON schema).
  - Without a key, or when the API is down, a deterministic keyword analyzer takes over, so the app always works.
  - Learned something new? Saving your skills updates the scores of all vacancies at once, without a new analysis.
- **Cover letters.** Drafted from the posting and your profile (name, skills and a few lines about yourself), and
  shown while Claude is still writing. In English, Polish, Ukrainian or Russian; the language of the posting is
  preselected. You can stop, edit, go back to the previous version and save the letter with the vacancy. Without a
  key, or when the API fails, a template is filled in instead.
- **Follow-up reminders.** Moving a vacancy to *Applied* schedules a nudge a week later (never in the past);
  closing it (offer or rejected) clears it. Due follow-ups appear in a panel above the board, where they can be
  snoozed or marked done, and as a chip on the card. The date can also be set by hand.
- **Skills from your resume.** Paste a CV and get skill suggestions to add to your profile in one click. The
  text is analysed on request and never stored or cached.
- **CSV export** of all your vacancies with notes and letters (UTF-8 with BOM for Excel, formula-injection safe).
- **Statistics:** pipeline, funnel (interview rate computed from the status *history*), most requested skills,
  your skill gaps, average salary per currency.
- **Your account:** changing the password signs out all other devices; deleting the account deletes everything in it.
- JWT authentication, per-user data isolation, limits on password guesses and on the AI endpoints.

| A vacancy: match and cover letter | Statistics |
| --- | --- |
| ![The skills a posting asks for, compared with the profile, and a cover letter](docs/vacancy.png) | ![Pipeline, requested skills, skill gaps and salaries](docs/stats.png) |

## Quick start

### With Docker

```bash
cp .env.example .env        # then set POSTGRES_PASSWORD and SECRET_KEY
docker compose up --build
```

Open http://localhost:3000 (the API docs are at http://localhost:8000/docs).
The backend container applies the Alembic migrations on start.

### Without Docker (SQLite, no Redis)

```bash
# backend
cd backend
python -m venv .venv && source .venv/bin/activate        # Windows: .venv\Scripts\activate
pip install -r requirements-dev.txt
export DATABASE_URL=sqlite+aiosqlite:///./dev.db
alembic upgrade head
uvicorn app.main:create_app --factory --reload            # http://localhost:8000

# frontend (another terminal)
cd frontend
npm install
npm run dev                                               # http://localhost:5173, proxies /api to :8000
```

## Tests and checks

```bash
cd backend  && pytest --cov=app && ruff check . && ruff format --check .
cd frontend && npm run lint && npm run typecheck && npm test && npm run build
```

End-to-end tests (Playwright) go through the real application in a real browser:

```bash
cd e2e && npm install && npx playwright install chromium
npm test                    # against the running `docker compose up`
npm run test:local          # without Docker: starts the API on a temporary SQLite database and the Vite server
```

`E2E_CHANNEL=chrome` (or `msedge`) uses a browser you already have. `npm run screenshots` retakes the pictures above.

The backend suite runs on in-memory SQLite by default. Set `TEST_DATABASE_URL` to a PostgreSQL URL to run
the same tests against Postgres (CI does both, and also checks that migrations apply, match the models and
roll back). CI also builds the images, starts everything with Docker Compose and runs the end-to-end tests against it.

## Architecture

```
frontend/ (React + TS)  ──/api──▶  backend/ (FastAPI)  ──▶  PostgreSQL
 nginx serves the SPA                  │                 └─▶  Redis (cache, rate limits)
 and proxies /api                      └─▶  Claude API (optional, with offline fallback)
```

```
backend/app
├── api/            routes (auth, vacancies, ai, stats, health) and dependencies
├── core/           settings (pydantic-settings), JWT and password hashing
├── db/             async engine/session, base, UTC datetime type
├── models/         User, Vacancy, StatusChange
├── schemas/        Pydantic request/response models
└── services/
    ├── skills.py       skill catalog and aliases (Postgres → PostgreSQL ...)
    ├── heuristic.py    offline extractor (sections, seniority, years)
    ├── llm.py          Claude extractor + fallback wrapper
    ├── analysis.py     extraction cache + match score + skills from a resume
    ├── rescore.py      new match scores for the whole board when the profile changes
    ├── letters.py      cover letters: Claude's stream, templates, switching between them
    ├── cache.py        Redis / in-memory cache behind one interface
    ├── followups.py    when a reminder is scheduled or cleared (pure functions)
    ├── export.py       CSV export
    └── stats.py        dashboard queries
```

### API

| Method | Path | Purpose |
| --- | --- | --- |
| POST | `/api/auth/register`, `/api/auth/login` | Create an account, get a JWT |
| GET/PATCH | `/api/auth/me` | Profile and skills (new skills update all match scores) |
| POST | `/api/auth/password` | Change the password; ends all sessions and returns a new token |
| POST | `/api/auth/delete-account` | Delete the account with everything in it (asks for the password) |
| GET/POST | `/api/vacancies` | List without the long texts (filter, search, sort, paginate) / create |
| GET | `/api/vacancies/reminders?until=YYYY-MM-DD` | Active applications whose follow-up is due, most overdue first |
| GET | `/api/vacancies/export.csv` | Download all vacancies as CSV |
| GET/PATCH/DELETE | `/api/vacancies/{id}` | Read with status history / partial update / delete |
| POST | `/api/vacancies/{id}/analyze` | Analyze the stored description |
| POST | `/api/ai/analyze` | Analyze pasted text without saving |
| POST | `/api/ai/profile-skills` | Suggest profile skills from pasted resume text (nothing is stored) |
| POST | `/api/ai/cover-letter` | Write a cover letter, streamed as server-sent events (nothing is stored) |
| GET | `/api/stats` | Dashboard numbers (cached) |
| GET | `/api/health` | Database and cache status |

Interactive documentation: `/docs`.

## Design decisions

- **Async end to end.** FastAPI + SQLAlchemy 2 async + asyncpg + `redis.asyncio` + `AsyncAnthropic`.
  bcrypt is CPU-bound, so hashing runs in a worker thread instead of blocking the event loop.
- **Redis is an optimisation, not a dependency.** Every Redis failure is logged and swallowed. Without
  `REDIS_URL` (or when Redis is unreachable at start) an in-process cache with the same interface is used.
  Redis holds cached dashboard stats (invalidated on writes), cached skill extractions (keyed by a hash of the
  text, so two users analysing the same posting cost one LLM call) and fixed-window rate-limit counters.
- **The LLM never has the last word.** The model only *extracts* skills, constrained by a JSON schema; the
  match score is computed by plain deterministic code. Posting text is passed as untrusted data (it may contain
  prompt-injection attempts), escaped so that it cannot close its own tag, and the output is validated again with
  Pydantic. If the call fails, times out, is refused or returns garbage, the keyword analyzer answers instead and the
  response says so (`provider`). Degraded answers are not cached.
- **Scores follow the profile.** What a posting asks for is stored with the vacancy, so new skills only need the
  plain comparison again, not the model. An analysis that is under way meanwhile reads the skills after the model has
  answered, under a row lock, so it cannot store a score for the old ones.
- **A stream that can start over.** A cover letter is shown while it is being written, but a refusal, a cut-off or a
  lost connection only turns up at the end. The stream therefore has three events: `delta` (more text), `restart`
  (forget what you have, a complete letter from the template follows) and `done`. A stream without `done` was
  cut off, and the browser says so instead of passing off half a letter as a whole one. Closing the dialog or pressing
  *Stop* hangs up, which also stops the model, and so the bill.
- **Letters do not make things up.** The prompt allows only facts from the profile, and the template can use nothing
  else. Still, the note under a letter by Claude asks the user to check it before sending.
- **No database connection waits for the LLM.** The read transaction ends before the call, so a slow model cannot use
  up the connection pool. The result is saved with a conditional `UPDATE`: if the description was edited in the
  meantime, the API answers 409 instead of storing a score for the old text.
- **Security basics.** bcrypt hashes, constant-time-ish login (a dummy hash is verified for unknown e-mails),
  JWTs with a required `exp`, 404 (not 403) for other users' vacancies, the app refuses to start in `prod`
  with the default secret, containers run as a non-root user.
- **Tokens that can be revoked.** Every token carries the account's random `session_key`, and the user is loaded for
  each request anyway. A new password means a new key, which ends all sessions at no extra cost.
- **Guessing passwords.** Ten wrong guesses from one address close the account to that address for 15 minutes; its
  owner can still sign in from elsewhere, so nobody can be locked out on purpose. Signing in and up also have a limit
  per address. nginx replaces `X-Forwarded-For` instead of extending it, so the address cannot be made up.
- **Typed text is not lost.** Closing a vacancy with unsaved changes asks first, and so does leaving the page.
- **Funnel from history.** Each status change is stored, so "reached an interview" stays correct for
  vacancies that were rejected afterwards.
- **Portable migrations.** Statuses are VARCHAR rather than a native enum type, JSON columns instead of
  Postgres arrays, constraint naming conventions: the same schema works on SQLite (tests) and PostgreSQL.
- **Optimistic UI.** Moving a card updates the board immediately and rolls back if the server refuses.
- **Reminders respect the user's calendar day.** The browser sends `until` computed from its own local date,
  so "today" is right in any time zone. Scheduling rules live in `services/followups.py` as plain functions
  and a date sent in the same request always beats the automatic one (so the form only sends the date when it
  was touched).
- **A resume is personal data.** Resume extraction uses its own prompt, is rate limited like the other AI
  endpoints, is never cached (unlike posting text), and the endpoint stores nothing: the client chooses which
  suggestions to save to the profile. What the user writes under *About you* is stored, because letters need it.

## Known limitations

- Limits per address slow down one guesser, not a botnet; that would take a CAPTCHA or a second factor.
- The JWT is kept in `localStorage`. A hardened deployment should use an httpOnly, SameSite cookie.
- Skill statistics are aggregated in Python over each user's analyses, which is fine for a personal tracker
  but would need a normalised `vacancy_skills` table at larger scale.
- The keyword catalog (`services/skills.py`) covers common web/backend technologies; unknown skills are still
  matched by name when the LLM extractor is enabled.
