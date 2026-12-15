# CI/CD setup

Two GitHub Actions workflows live in `.github/workflows/`.

## `ci.yml`: runs on every pull request and every push to `main`

| Job | Steps |
|---|---|
| **verify** | `npm ci` → `npm run lint` (ESLint) → `npm run typecheck` (3 tsconfigs: tests/shared, web, worker) → `npm run test:coverage` (Vitest, coverage uploaded as an artifact) → `vite build` → `wrangler deploy --dry-run` (proves the Worker bundles with its Durable Object config) |
| **e2e** | Generates throwaway secrets, starts the real Workers runtime locally (`wrangler dev --test-scheduled`), and runs `scripts/smoke.mjs`: 30+ checks across auth, CSRF, groups, invites, entries, privacy, REST + WebSocket chat, cron, lockout, logout |

Needs no secrets. Recommended: make both jobs **required status checks** on `main`
(Settings → Branches → Branch protection rule → "Require status checks to pass" → select *Lint, typecheck, test, build* and *End-to-end smoke test*).

## `deploy.yml`: deploys to Cloudflare after CI passes on `main` (or manually)

Deploys the API Worker first (including Durable Object migrations), then the Pages site.

### One-time setup

1. **Create the Cloudflare API token** (Cloudflare dashboard → My Profile → API Tokens → Create Token → *Custom*). Permissions:
   - Account → **Workers Scripts: Edit**
   - Account → **Cloudflare Pages: Edit**
   - Account → **Account Settings: Read**
   - (If using a custom domain) Zone → **Workers Routes: Edit**
2. **Add GitHub repository secrets** (Settings → Secrets and variables → Actions):
   - `CLOUDFLARE_API_TOKEN`: the token above
   - `CLOUDFLARE_ACCOUNT_ID`: shown on the Cloudflare dashboard sidebar
3. **Create the GitHub environment** `production` (Settings → Environments). Optionally add required reviewers so deploys wait for approval.
4. **Create the Pages project** once:
   ```powershell
   npx wrangler pages project create webugeting --production-branch main
   ```
5. **Set the Worker's secrets** once (each command prompts for the value):
   ```powershell
   npx wrangler secret put MASTER_KEY --config worker/wrangler.toml
   ```
   ```powershell
   npx wrangler secret put SESSION_SECRET --config worker/wrangler.toml
   ```
   Generate values with `openssl rand -base64 32` (MASTER_KEY, exactly 32 bytes) and `openssl rand -base64 48` (SESSION_SECRET).
   Optional: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and `RESEND_API_KEY` (email setup: `docs/EMAIL.md`).
   To become the app's owner (Admin dashboard): `npx wrangler secret put ADMIN_BOOTSTRAP_TOKEN --config worker/wrangler.toml` with a long random value (`openssl rand -hex 24`), then sign in, open `/admin`, and enter it. It only works once, while there's no owner.
   **Back up MASTER_KEY somewhere safe.** Losing it makes all stored data unreadable.
6. **Set `APP_ORIGIN`** in `worker/wrangler.toml` `[vars]` to your real site origin (no trailing slash).
7. **Google sign-in** (optional): Google Cloud Console → APIs & Services → Credentials → OAuth client ID (Web). Authorized redirect URI: `https://<your-origin>/api/auth/google/callback`.
8. **TLS 1.3**: see `docs/SECURITY.md`.

### Order matters on the very first deploy
The Pages project's service binding (`wrangler.toml` → `[[services]] API = webugeting-api`) needs the Worker to exist, so the first deploy must run the Worker step before Pages. The workflow already does this.

## Running the same checks locally

```powershell
npm run lint
```
```powershell
npm run typecheck
```
```powershell
npm test
```
```powershell
npm run build
```

End-to-end (two terminals). Start the Worker first:
```powershell
npm run dev:worker
```
Then, in a second terminal (set SMOKE_ORIGIN to the APP_ORIGIN in worker/.dev.vars):
```powershell
$env:SMOKE_ORIGIN = "http://localhost:5173"; npm run test:e2e
```

Layout audit (manual, after layout or CSS changes). With the Worker and `npx vite` running and the demo seeded (`npm run seed`) on a fresh state:
```powershell
node scripts/overflow-audit.mjs --probe 240
```
It adds worst-case content (longest names, notes and amounts, as unbroken words) to the demo accounts, opens every page, panel and Log sheet state at widths from 320px to 1920px, and fails if anything sticks out of its card, makes the page scroll sideways, or squeezes text into a column a letter or two wide. `--probe` also reports the widest size below 320px where something first breaks. It changes the demo data, so re-seed from a fresh state before running it again.

## Notes
- npm may warn that the `workerd` postinstall script was not approved (`npm warn allow-scripts`). Local runs worked without it. If `wrangler dev` complains about a missing binary, run `npm approve-scripts workerd` and reinstall.
- Node 22 is used in CI; `engines` allows ≥ 20.
