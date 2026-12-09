# Hustle Board (Webugeting)

Side-hustle money-making challenges with friends. Someone creates a challenge group and shares an invite link. Everyone logs what they earn each day (with category and an optional "how I made it" note). Every **Sunday at 09:00 UTC** the weekly leaderboard publishes, and opted-in members get an email naming the leader. Groups last anywhere from a week to two years, then become read-only archives. Each group has a private chat. Friends (added by @username) can message each other directly and invite each other to challenges with one click, and anyone can be blocked. Users can permanently delete their account, which purges everything tied to it across the app. New users get a short onboarding (skills, interests, look and privacy; see `docs/ONBOARDING.md`). Staff get an Admin dashboard to find users, change roles, suspend or delete accounts, and review reported direct messages, with every action logged. The home page shows the top 5 most profitable categories across the app, refreshed daily.

> **Open questions for the product owner are in [QUESTIONS.md](QUESTIONS.md).**

## Stack

- **React 19 + Vite** SPA on **Cloudflare Pages** (`web/`)
- **Cloudflare Worker** API + daily cron (`worker/`), reached from Pages via a service binding (`functions/`)
- **Durable Objects** for storage, with every value **AES-256-GCM encrypted** at rest
- Shared TypeScript business rules used by both browser and Worker (`shared/`)
- Vitest unit tests, a real-runtime end-to-end smoke test, ESLint, GitHub Actions

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/SECURITY.md](docs/SECURITY.md) and [docs/CI.md](docs/CI.md). Email setup: [docs/EMAIL.md](docs/EMAIL.md).

## Getting started

You need Node.js 22 or newer. Then, from the project folder:
```powershell
npm install
```
```powershell
npm run dev
```
That creates `worker/.dev.vars` with fresh local secrets the first time, then starts the API Worker (port 8787) and the web app (port 5173) together. Open http://localhost:5173. Ctrl+C stops both.

To get demo accounts, a challenge, entries, chat, friends and DMs to click around in, run this in a second terminal while `npm run dev` is running:
```powershell
npm run seed
```
It prints the demo usernames and their (local-only) password. Sign in as `owner` to use the Admin dashboard at http://localhost:5173/admin. All local data lives in `.wrangler/` and never touches Cloudflare; delete that folder to start from scratch.

Locally, emails (like password-reset links) are printed in the `npm run dev` terminal instead of being sent. Trigger the daily job with http://localhost:8787/__scheduled?cron=0+9+*+*+*

## Scripts

| Script | What it does |
|---|---|
| `npm run dev` | API + web app together, with local secrets created if missing |
| `npm run seed` | Demo accounts and data in a running local dev server |
| `npm run setup` | Only create `worker/.dev.vars` (never overwrites) |
| `npm run dev:worker` / `dev:web` | Start just one of the two |
| `npm test` | Unit and component tests (Vitest) |
| `npm run test:coverage` | Same, with coverage |
| `npm run test:e2e` | End-to-end smoke test against a running `dev:worker` |
| `npm run lint` | ESLint |
| `npm run typecheck` | TypeScript for tests/shared, web and worker |
| `npm run build` | Typecheck and production build to `dist/` |
| `npm run deploy:worker` / `deploy:pages` | Manual deploys (CI normally does this) |

## Project layout

```
shared/          business rules shared by browser + worker (money, weeks, rankings, validation, privacy, passwords)
web/             React app (pages/, components/, lib/)
worker/src/      API worker: app.ts (routes), auth/, crypto/, services/ (logic), durable.ts (DO adapters), cron.ts
functions/       Pages Function that forwards /api/* to the worker
tests/           unit tests (shared/, worker/, web/)
scripts/         smoke.mjs end-to-end test
docs/            architecture, security, CI and email setup
```

## Working agreements

- Test the business rules. Every rule in `shared/` and `worker/src/services/` has tests.
- **Bug fixes are test-first:** write a test that fails because of the bug, watch it fail, then fix the root cause.
- Don't leave "this was already here" comments. Track issues to their source.
