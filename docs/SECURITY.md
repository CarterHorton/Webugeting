# Security notes

PCI-DSS is out of scope: there are no card or bank connections. The app still stores personal financial data, so:

## Encryption at rest: AES-256-GCM
- `MASTER_KEY` (32 random bytes, Worker secret) is the root. It is never used directly.
- HKDF-SHA256 derives **one AES-256-GCM key per Durable Object** (`do:<namespace>:<id>`) plus purpose keys (email index, Google index, pending-signup cookie, OAuth state).
- `EncryptedStore` encrypts **every value** before it reaches Durable Object storage, with a fresh 96-bit IV each time. The storage key is bound as AAD, so values can't be swapped between slots without detection.
- Storage **key names** are plaintext (needed for prefix and range listing). They hold only random ids, dates, timestamps and public usernames.
- Verified locally: the on-disk SQLite files contain no plaintext emails, notes, chat, group names or password hashes.
- **Rotation:** changing `MASTER_KEY` makes existing data unreadable. Rotation needs a re-encryption migration (not built yet).

## Passwords
- Strength rules are in `shared/password.ts`, enforced in both the browser and the Worker.
- Hashed in the **Worker** with PBKDF2-HMAC-SHA256, 100,000 iterations (the Workers maximum), 16-byte salt. The Durable Object only receives the hash.
- Constant-time comparison. A dummy hash is computed for unknown users so response timing doesn't reveal which accounts exist. One generic error message for all failures.
- 5 failed attempts from one address lock **that address** out of the account for 15 minutes (IPv6 counted per /64). Other addresses, like the owner's own, can still sign in, so a stranger who knows a username can't lock its owner out. A locked attempt gets the same answer as a wrong password, so the lock never reveals that an account exists. Addresses are kept only as a keyed hash, inside the account's encrypted storage.
- **Password reset:** single-use link, valid 30 minutes, newest link only. The user's DO stores just a SHA-256 hash of the token. The token sits in the URL `#fragment` (never sent to servers or in Referer) and the page strips it from the address bar. "Forgot password" replies the same for unknown emails and sends after responding, so neither content nor timing reveals accounts. At most 3 reset emails per account per hour. Every bad link (wrong, expired, used, unknown account) gets the same error. A reset clears any login lock and **signs out every other device** (see Sessions).

## Emails
- Stored encrypted inside the user's Durable Object. Lookups use an HMAC-SHA256 **blind index**, so the registry never sees the address.
- Never returned by the API (`/api/me` excludes it), and the email log fallback doesn't print addresses.

## Sessions and CSRF
- Session cookie: HMAC-signed, `HttpOnly; Secure; SameSite=Lax`, 7-day expiry. Signed with `SESSION_SECRET`. There are no refresh tokens; this one cookie is the whole session.
- **Revocation:** each cookie carries the account's *session version*, and every signed-in request checks it against the user's Durable Object (and that the account still exists). A password reset, or **Settings → Log out of all devices** (`POST /api/auth/logout-everywhere`, which also signs out the device that pressed it), bumps the version, so every cookie issued before it is rejected at once, on every device; the device that did the reset gets a fresh cookie. The reset also closes the account's open chat and DM WebSockets with code 4001, which makes those browsers recheck and drop to the sign-in page immediately. Any other 401 on a signed-in page signs that screen out too.
- Every state-changing request must carry `Origin == APP_ORIGIN`. WebSocket upgrades are Origin-checked too (prevents cross-site WebSocket hijacking).
- `?next=` redirects only allow in-app paths.

## Account deletion
- `DELETE /api/me` requires the username typed out, plus the password for password accounts (wrong guesses count toward the lockout).
- Synchronously: the username, email blind index and Google blind index are released from the registry, and the user's Durable Object storage is erased (`deleteAll`). Every signed-in request checks the account still exists, so all sessions die at once.
- Then a purge plan stored (encrypted) in that same object runs from alarms in batches of 50: group entries, chat and leaderboard rows; DM conversations (both sides); everyone's friend, request, block and invite lists (a hidden "blocked by" index makes block lists findable); and the anonymous global totals. Steps are idempotent and retried every minute on failure. When the plan is done the object is empty.
- Social and inbox writes refuse to store anything for an account that doesn't exist, so a request racing the deletion can't recreate data under the old id.

## Staff and moderation
- Roles (`shared/roles.ts`): user < moderator < admin < owner. The Worker checks the caller's role in their own Durable Object on every `/api/admin/*` request; non-staff get 404. Staff act only on lower-ranked accounts and never on themselves.
- The owner is claimed once with the `ADMIN_BOOTSTRAP_TOKEN` secret (compared as SHA-256 digests in constant time), and only while no owner exists.
- Reviewing a user's direct messages, removing a message, suspending, lifting a suspension and deleting all require a written reason, and every staff action is appended to an encrypted audit log in the registry Durable Object (admins and the owner can read it). Opening a conversation is logged every time.
- Suspension revokes all sessions (session version bump), closes open WebSockets, and blocks issuing new sessions.
- **Rank is preserved:** nobody below the owner can view, suspend, delete, review or change the owner, nobody can make another owner, and nobody can raise anyone to their own rank or above (`tests/shared/roles.test.ts`). Reviewing a DM conversation requires outranking **both** people in it, so a moderator can't read a user's chat with the owner or an admin.
- **The owner can't be looked up:** their profile and friend requests by username answer "User not found", like a name that doesn't exist.
- Known gap: review isn't limited to reported conversations (QUESTIONS.md A13). The audit log outlives account deletion (A14).

## Impersonation and phishing
- New usernames and display names can't look like staff (`shared/impersonation.ts`): words like admin, moderator, support, security, official, verified, webudgeting and cachedout are refused anywhere in a name; short ones (mod, root, staff, owner, help, info, system, ceo) as whole words. Names are normalized first (case, accents, Cyrillic/Greek lookalikes, leetspeak such as 4dm1n, doubled letters). Display names also can't contain check marks or trademark symbols (fake badges). Existing names are kept.

## Chat reports
- Anyone can report a message from someone else in a DM or group chat they're in (`POST /api/reports`), with a reason. The server copies the message itself, so a report can't misquote anyone. One report per person per message; 10 reports an hour per person.
- **XSS:** reported text is kept verbatim, because moderators need the real wording, and is treated as untrusted plain text everywhere. Invisible and bidirectional-override characters are stripped on the way in, since they're used to disguise links. The web app renders it only as React text: there is no `dangerouslySetInnerHTML` anywhere. The moderator email HTML-escapes every user-written field, puts no user text in the subject (no header injection), and defangs links (`hxxps://evil[.]example`, `javascript[:]`) so they can't be clicked. Tests feed `<script>` and `<img onerror>` payloads through each path.
- Every moderator, admin and the owner is emailed about a new report, except anyone in it. Reports are stored encrypted in the registry. Staff don't see reports about themselves, only someone who outranks the reported person can close a report, and closing it (with a note) is audited.

## Google OAuth
- The OAuth handshake uses the **Arctic** library (`GoogleStrategy` in `worker/src/auth/strategies.ts`).
- Authorization code flow with **PKCE** plus a signed, short-lived `state` cookie.
- The user's identity comes from the ID token returned directly by Google's token endpoint over TLS. Its issuer and audience are checked, so tokens issued for other apps are refused.
- Never auto-links to an existing account by email (that would allow account takeover). Linking requires being signed in.
- Requires a verified Google email for new accounts.

## In transit: TLS 1.3 + post-quantum key exchange
TLS is terminated by Cloudflare. To require **TLS 1.3 only**, set it in the dashboard for your zone:
SSL/TLS → Edge Certificates → **Minimum TLS Version: TLS 1.3**, and enable **Always Use HTTPS**.
(`*.pages.dev` hostnames use Cloudflare's defaults; a custom domain is needed to pin the minimum version.) HSTS headers are sent by both the Worker and Pages (`web/public/_headers`).

**Post-quantum readiness.** The "use multiple methods together" idea is called **hybrid key exchange**: each TLS 1.3 connection combines classical X25519 with the post-quantum **ML-KEM-768** (`X25519MLKEM768`). An attacker would have to break both to read the traffic. That protects chats and financial data against "harvest now, decrypt later" attacks.
- Cloudflare enables this by default on visitor connections for all plans, including free. No code or config is needed. ([Cloudflare: PQC in products](https://developers.cloudflare.com/ssl/post-quantum-cryptography/pqc-cloudflare-products/), [PQC GA announcement](https://blog.cloudflare.com/post-quantum-cryptography-ga/))
- It only applies when the browser supports it: Chrome/Edge 131+, Firefox 132+, Safari 26+. Older browsers fall back to classical X25519.
- Requiring TLS 1.3 (above) matters, because the hybrid exchange only exists in TLS 1.3.
- Everything behind the edge (Pages → Worker → Durable Objects) runs inside Cloudflare over service bindings, not the public internet. Outbound calls (Google, the email provider) depend on those servers supporting post-quantum key exchange.
- **How to verify after deploying:** open the site in Chrome → DevTools → Security tab → the connection should show key exchange `X25519MLKEM768`.
- **Not yet post-quantum:** the certificates (signatures) that prove the site's identity. Browsers don't support post-quantum certificates yet, and Cloudflare will switch them when they do. Signatures only need to resist attacks *at connection time*, so this doesn't enable harvest-now-decrypt-later.
- **At rest:** AES-256-GCM and HMAC-SHA256 are already considered quantum-resistant at these key sizes (Grover's algorithm only halves the effective strength, leaving ~128-bit security).

## Access control
- Group data is returned only to members. Non-members get 404 (not 403), so group ids can't be probed.
- Invite codes are 96-bit random and can be reset by the owner. Only the owner sees the code.
- Public profiles pass through one filter (`shared/privacy.ts → toPublicProfile`). Everything defaults to hidden.
- The API Worker has `workers_dev = false`, so it is reachable only through the Pages service binding.
- Direct messages are encrypted at rest like everything else (per-conversation AES-256-GCM key) and can only be sent between people who are friends on both sides. Blocking ends the friendship, so it immediately stops new messages, friend requests and challenge invites. The blocked person isn't told.

## Known gaps (see QUESTIONS.md)
No email verification at sign-up yet. No data export. Group chat messages can be reported but not yet removed by staff. The Worker's own limits on `/api/auth/*` (below) run after the request is billed, so also add the zone rule.

## Rate limits on sign-in and sign-up
- `worker/src/auth/rate-limit.ts` limits POSTs under `/api/auth/` (not sign-out) per client address, using the Workers Rate Limiting bindings in `worker/wrangler.toml`: `AUTH_LIMITER` (10 a minute) and, on `/api/auth/register` and `/api/auth/google/complete`, `SIGNUP_LIMITER` (3 a minute). IPv6 addresses count per /64. Over the limit the API answers 429 with the same message for every route, so it says nothing about accounts. Counts are kept per Cloudflare location and are approximate.
- Every other write (POST, PUT, PATCH, DELETE) is limited per signed-in account, or per address without a session, by `enforceWriteLimits`: 60 writes a minute overall, plus 30 chat messages, 20 earnings entry changes, 15 social actions (friend requests and accepts, blocks, group invites, joining a group) and 3 new groups a minute. Every limit answers with the same 429 message. Messages sent over a chat WebSocket don't pass through these; each conversation's own per-sender limit in its Durable Object covers them.
- The bindings only allow 10- or 60-second windows. Hourly or daily caps per account (for example, groups created a day) would need counters in that account's UserDO; none exist yet.
- Missing bindings, loopback and requests without `CF-Connecting-IP` are not limited, so local dev and the CI smoke test run as before.
- Zone rule (free plan, one rule allowed), set in the Cloudflare dashboard: zone carterbhorton.com, Security, Security rules, Create rule, Rate limiting rule. Match `(starts_with(http.request.uri.path, "/api/auth/") and http.request.method eq "POST")`, count by IP, 5 requests per 10 seconds, action Block for 10 seconds. This stops floods at the edge before they reach the Worker and count toward its daily request quota.
