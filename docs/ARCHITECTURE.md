# Architecture

```
 Browser (React SPA)                      Cloudflare
 ───────────────────                      ─────────────────────────────────────────────────────────
  web/src  ── HTTPS / WSS (TLS) ──►  Pages  ── dist/ (static React build)
                                       │
                                       └─ functions/api/[[path]].ts ── service binding ──►  Worker "webugeting-api"
                                                                                              worker/src/app.ts  (routes, auth, validation)
                                                                                              worker/src/index.ts (fetch + daily cron)
                                                                                                    │ RPC / fetch (WebSocket)
                                                                       ┌────────────────┬──────────┴───────┬─────────────────┐
                                                                    RegistryDO        UserDO (1/user)   GroupDO (1/group)   GlobalStatsDO
                                                                    usernames,        profile, private   members, shared     anonymous
                                                                    email/google      entries, groups,   entries, weekly     category totals,
                                                                    indexes, invites, login lockout      snapshots, chat     daily top 5
                                                                    active groups     friends, blocks,   (WebSocket hub)
                                                                                      DM inbox
                                                                    + DirectChatDO (1 per pair of users): direct messages, live WebSocket push
```

## Tiers

| Tier | What | Code |
|---|---|---|
| Presentation | React 19 + React Router SPA built by Vite, served by Cloudflare Pages | `web/` |
| Middleware | One Cloudflare Worker: routing, sessions, auth strategies, input validation, orchestration across Durable Objects, cron | `worker/src/app.ts`, `worker/src/index.ts`, `functions/` |
| Storage | Durable Objects (SQLite-backed), every value AES-256-GCM encrypted | `worker/src/durable.ts`, `worker/src/services/*` |

Shared business rules (money, dates and weeks, rankings, validation, privacy filtering, password policy) live in **`shared/`**. The browser and the Worker import the *same* code, so the UI can validate and compute instantly while the Worker re-checks everything. The browser handles live password feedback, end-date preview, "this week so far" standings, and category breakdowns. The Worker does only what must be trusted.

## Durable Objects

| Object | Instances | Holds |
|---|---|---|
| `RegistryDO` | 1 (`"global"`) | username → userId, email blind index → userId, Google blind index → userId, invite code → groupId, list of groups and users with recurring spending the cron visits. Single-threaded, so uniqueness checks are atomic. |
| `UserDO` | one per user | profile, encrypted email, password hash, privacy settings, login lockout state, the user's private copy of every entry, list of their groups, friends / requests / blocks / challenge invites (`SocialService`), DM inbox with unread counts, personal budgeting (`SpendingService`: spending ledger, check-ins, recurring rules, personal subcategories, essential override) |
| `GroupDO` | one per challenge | metadata, members, custom categories, entries shared with the group, weekly snapshots and final results, chat messages, live chat WebSockets (Hibernation API) |
| `GlobalStatsDO` | 1 | per-day, per-category totals (no user ids) and the published top 5 |
| `DirectChatDO` | one per pair of users (name `dm:<lowId>:<highId>`) | the pair's direct messages and their open WebSockets (receive-only) |

DO classes in `worker/src/durable.ts` are thin adapters. All logic is in `worker/src/services/*.ts`, which talk to an `EncryptedStore` wrapper. Tests swap in an in-memory store (`tests/worker/helpers.ts`).

## Key flows

- **Log earnings:** browser → `POST /api/me/entries` → Worker validates → each selected `GroupDO.addEntry` (checks membership, dates, categories) → `UserDO.addEntry` (private copy, with the groups that accepted it) → `GlobalStatsDO.record` (only if shared with a group).
- **Personal budgeting:** `/api/me/spending/*`, `/api/me/check-ins` → `UserDO` (`SpendingService`); spending never reaches profiles or global stats, and reaches groups only as below. The monthly overview is computed in the browser (`shared/overview.ts`). Recurring rules list the user in `RegistryDO` (`recurring:<userId>`); the daily cron calls `UserDO.runRecurring` for each, which creates due entries idempotently.
- **Budget challenges (spending → groups):** whenever a user's spending changes for a date (add or delete an entry, check in or undo it, a recurring entry created by a new rule or the cron, joining a budget challenge), the Worker (`spending-sync.ts` → `services/budget-sync.ts`) lists the user's budget challenges from their group list (`GroupRef.type`), asks each `GroupDO.budgetPushTarget` what it counts and which days it scores for them, reads that date range from `UserDO.spendingLedger`, filters it with `groupSpendingDays` (shared/budget-group.ts) and sends the whole day to `GroupDO.receiveBudgetDays`. Only counting totals per category (or group subcategory; just the day's total under `unsplit` if the user hid "Spending totals per category" from group members, in which case `GroupDO.hideBudgetSplit` also strips what the group already holds), "logged", "checked in" and the entries ticked "share this" (counting ones only) leave the user: never essentials (unless the group counts everything), income, personal subcategories or notes of unshared entries. The GroupDO re-validates every day against its own rules, skips days outside the challenge, before the member joined or in a published week, and stores each as `bday:<userId>:<date>` (replacing the day; an empty day deletes it). The first non-empty day sets `meta.budgetDataAt`, which locks what counts. The live board ("this week so far" / "whole challenge") and per-category totals are computed in the browser (`web/src/lib/budget-board.ts`, `budgetMembers` + `rankBudgetBoard`) from `GET /api/groups/:id/spending`. On Sundays `GroupDO.tick` scores the same days into `bsnap:<weekId>` (and `bfinal` when the challenge ends) with `buildBudgetSnapshot`; the email uses `budgetLeaderLine`. Account deletion's `GroupDO.purgeUser` deletes the person's `bday:` days and budget and re-ranks budget snapshots with `removeFromBudgetSnapshot`.
- **Profiles:** `GET /api/users/:username` → the Worker reads the viewer's challenge list (if signed in) and the owner's budget standings (`GroupDO.budgetStanding` for each of the owner's budget challenges) → the owner's `UserDO.getPublicProfile` works out how the viewer relates to them (blocked / friend / in a challenge together, from its own social state) and builds the full profile, including this month's budget items → `toPublicProfile` (shared/privacy.ts) keeps only what each item's audiences allow. Spending never feeds global stats.
- **Weekly leaderboard:** cron `0 9 * * *` → for each active group `GroupDO.tick(now)` publishes every week whose Sunday 09:00 UTC has passed (idempotent, catches up after missed runs) and archives ended groups → opted-in members get an email with the week's leader.
- **Friends:** a friendship is stored on *both* users' `UserDO`s. The Worker runs the two-sided steps in `services/friend-flows.ts` (request → receive, accept → confirm, block → sever); each side checks its own state, so only your own object decides who you've blocked. A request to someone who blocked you is dropped silently.
- **Onboarding:** `/api/me/onboarding/*` → `UserDO` validates each step with `shared/onboarding.ts`, stores answers under the encrypted `hustle` key and progress and appearance on the profile record (design: `docs/ONBOARDING.md`).
- **Chat reports:** `POST /api/reports` → the message is fetched from the `DirectChatDO` / `GroupDO` the reporter belongs to → stored in `RegistryDO` (`report:` keys, encrypted) → `waitUntil` emails each staff member (`reportEmail` in `worker/src/email.ts`) → staff list and close reports from the admin Reports tab.
- **Admin dashboard:** `/api/admin/*` → `requireStaff` reads the caller's role from their `UserDO` → rules from `shared/roles.ts` → acts on the target's `UserDO` / `DirectChatDO` → appends to the audit log in `RegistryDO` (which also keeps a `staff:` index of roles and lists users by username).
- **Account deletion:** `DELETE /api/me` → `UserDO.deleteAccount` frees the login in `RegistryDO` (which also drops them from the daily recurring-entries list), erases its own storage (spending ledger, check-ins, subcategories, recurring rules and private income included) and saves a purge plan → its alarm calls `GroupDO.purgeUser`, `DirectChatDO.wipe`, other users' `UserDO.forgetUser` and `GlobalStatsDO.record` (shared hustle earnings only; spending never reaches it) in batches until the plan is empty. A group refuses spending from a non-member, so a budget sync still in flight can't put their days back.
- **Direct messages:** `POST /api/dms/:username/messages` → Worker checks both `UserDO`s still list each other as friends → `DirectChatDO.send` stores and pushes it → both inboxes updated. Sockets only receive, so every send passes the friendship check.
- **Friend invites:** `POST /api/groups/:id/invite-friend` → inviter must be a friend and a member (`GroupDO.checkFriendInvite`) → invite stored on the friend's `UserDO` → accepting calls `GroupDO.joinByFriendInvite` (inviter must still be a member).
- **Chat:** browser opens `wss://…/api/groups/:id/chat` → Worker checks the session and Origin → forwards the upgrade to `GroupDO` → messages are validated, rate-limited, encrypted, stored and broadcast.

## Calendar rules

A leaderboard week covers entry **dates** Sunday–Saturday and is published the following **Sunday at 09:00 UTC**. After that, entries for that week are locked. Entry dates come from the user's local calendar. The server allows one day of time-zone slack (see `shared/time.ts`, `shared/validation.ts`).
