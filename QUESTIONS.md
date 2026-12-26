# Questions for Carter

Answer inline (just type under each question) and I'll pick it up next session.

- **Part A** is decisions that shape big parts of the app. I either left them unbuilt or built the most reversible version and marked it.
- **Part B** is small decisions I made so work could continue. Change any you disagree with.

---

## Part A: Big decisions (please answer)

### A1. ~~Passport.js can't run on Cloudflare Workers~~ **Decided 2026-12-09: Google sign-in uses Arctic**
Passport.js needs an Express/Node server, which our Cloudflare Worker middle tier isn't. Carter chose to stay on Cloudflare (free tier) and use **[Arctic](https://github.com/pilcrowonpaper/arctic)** (MIT, ~1.5M weekly npm downloads) for the Google OAuth handshake. Our own code still handles password login, password hashing and the session cookie; Passport doesn't do those either.
Code: `worker/src/auth/strategies.ts` (`LocalStrategy`, `GoogleStrategy`).

### A2. "Chats encrypted with TLS 1.3 with multi-key hashing": what did you mean by multi-key hashing?
What's in place now:
- **In transit:** chat runs over `wss://`, which is TLS. TLS 1.3-only is a Cloudflare dashboard setting (SSL/TLS → Edge Certificates → Minimum TLS Version = 1.3). It can't be set in code. See `docs/SECURITY.md`.
- **At rest:** every message is encrypted with AES-256-GCM using a separate key for each group. Each key is derived with HKDF from a master key, and every message is tamper-checked.

Did "multi-key hashing" mean one of these?
- (a) The per-group key derivation above.
- (b) **End-to-end encryption**, where the server can't read chats at all. That's a big change: browsers would hold the keys, there would be key exchange when people join, and new members couldn't read old history.
- (c) Something else, such as message signing.

> Answer: "I want the TLS to be ready for post quantum ... by making the key using multiple methods of PKI."
>
> **Decided / done (no cost, no code):** That idea is *hybrid key exchange*. Cloudflare already does it by default on every plan: TLS 1.3 connections combine classical X25519 with post-quantum ML-KEM-768 (`X25519MLKEM768`), so both would have to be broken. Your action items:
> - After deploying on a custom domain, set Minimum TLS Version = 1.3, because hybrid only exists in 1.3.
> - Check Chrome DevTools → Security, which should show `X25519MLKEM768`.
>
> Certificates are still classical industry-wide, which doesn't affect "harvest now, decrypt later". Stored data uses AES-256, which is already quantum-resistant. Details: `docs/SECURITY.md` → "In transit". No end-to-end chat encryption (option b) was built.

### A3. Friends system: what should "friends" be?
The brief says the app uses relationships, but it doesn't say how people become friends. Right now people connect **only through challenge groups** (invite links). Everyone has a public `@username` page that shows only what they choose to share. I did **not** build friend requests or friend lists. Should there be:
- (a) Friend requests and accept, with a friends list?
- (b) One-way "follow"?
- (c) Nothing beyond groups?

And should privacy settings have a "friends only" level between public and private?

> Answer: "Friends should be friends and unlocks easily inviting to a group and direct messaging. Includes the ability to block users as well."
>
> **Done:** friend requests (by @username or from a profile), accept/decline/cancel, unfriend, and blocking. Friends unlock direct messages and one-click challenge invites. Small calls I made:
> - If you request someone who already requested you, you become friends right away.
> - Blocking ends any friendship or pending request on both sides. The blocked person isn't told: their friend requests look "sent" but never arrive.
> - You must unblock someone before sending them a request.
> - Limits: 500 friends, 100 outgoing pending requests. Past 200 waiting incoming requests, new ones are dropped (anti-spam).
>
> - Any member (not just the owner) can invite a friend to a challenge. Joining that way needs no invite link, but the inviter must still be in the group.
> - Blocking doesn't remove anyone from a challenge you share. Their group chat messages are hidden from you, but leaderboards stay complete.
> - Direct messages: you can read old messages after unfriending, but you can't send new ones.
>
> **Decided 2026-12-14 (budget challenge spec §9):** every profile item is chosen per audience: **group members / friends / public profile**. Built in `shared/privacy.ts` and Settings; see B54.

### A4. "Posting": is there a social feed?
You listed "posting" as something users might show publicly. Right now the only "posts" are the optional *"how I made it" notes* on earnings entries. Users can show recent notes on their public profile. Do you want a real post feed: status updates, likes, comments, a global or friends feed?

> Answer:

### A5. Email provider (needed for the weekly emails, plus password reset and email verification)
Cloudflare's own email sending can only deliver to verified addresses, so a transactional email provider is required. I wrote a `ResendSender` (`worker/src/email.ts`) that activates when `RESEND_API_KEY` and `EMAIL_FROM` are set. Until then, emails are only logged. Which provider do you want: Resend, Postmark, SendGrid, or AWS SES? Do you own a domain to send from?

Because there's no email provider yet, these are **not built**:
- **Password reset ("forgot password")**
- **Email verification at sign-up**

Both are important before launch.

> Answer: "Suggest an email provider. Keep in mind that I don't want to spend money."
>
> **Recommendation: Resend, free plan.** It's already wired up: set `RESEND_API_KEY` and `EMAIL_FROM` as Worker secrets.
> - **Free plan:** 100 emails/day (per Resend's docs), and reportedly 3,000/month. Verify at resend.com/pricing. That covers Sunday emails for a few hundred users, plus resets and verifications.
> - **Why not the others:** Cloudflare Email Service is free only to *verified* addresses; arbitrary recipients need Workers Paid ($5/mo). SendGrid dropped its free tier. SES costs money after its trial.
> - **One unavoidable cost:** every reputable provider needs a domain you own to send from. Gmail/Outlook addresses get rejected by DMARC when sent through a third party. A domain is about $10/yr at Cloudflare Registrar (at-cost pricing) and would also give you the custom domain needed for TLS 1.3-only (A2).
> - **Until you have a domain:** Resend's test sender only delivers to your own account email. That's enough to test the weekly email to yourself.
>
> **Decided:** you have carterbhorton.com. Email sends from `noreply@mail.carterbhorton.com` (a subdomain, so app mail never affects your main domain). Setup steps: `docs/EMAIL.md`.
>
> **Done:** password reset. **Not built yet:** email verification at sign-up.

### A6. Hosting shape: Pages plus a separate Worker
Pages Functions can't *define* Durable Objects or cron triggers. So the app is:
- **Pages**: the React app, plus a tiny `functions/api/[[path]].ts` proxy.
- **One Worker** (`webugeting-api`): the API, all Durable Objects, and the Sunday cron. Pages reaches it through a service binding.

This keeps your 3 tiers. Cloudflare now also offers "Workers with static assets" (one deployable instead of two). OK to stay on Pages?

> Answer:

### A7. What counts as "money made": gross revenue or profit?
Entries are positive amounts, in cents, from $0.01 to $1,000,000 per entry. No expenses or negative amounts. If someone spends $40 on supplies to earn $100, should they log $100 or $60? Should there be an expenses field, with rankings on profit?

> Answer: "Make it a setting whether expenses should be tracked in a group or not."
>
> **Done.**
> - **The setting:** each group has a **"Track expenses and rank by profit"** setting. It's chosen at creation, and the owner can change it on the Members tab until the first entry is logged, so scoring can't change mid-competition.
> - **In profit groups:** the entry form shows a "Spent" field.
>   - The leaderboards (official, live, final) and the Sunday email rank by **earned − spent**.
>   - A $0-earned, supplies-only day is allowed, and a week can be negative.
>   - Nobody is "leader" for a week in which no one made a profit.
> - **In normal groups:** expenses are never sent to the group. They stay in your private ledger.
> - **Small call (B19):** the global top-5 now counts each shared entry's profit (earned − spent, floored at $0), since it's "most profitable categories". Entries without expenses count the same as before.

### A8. Leaderboard reveal vs. live activity
Members see each other's entries in the group's **Activity** feed as they're logged. That feed is where the idea-sharing notes live. The **official** leaderboard publishes Sunday 09:00 UTC. A week covers entries dated Sunday through Saturday, and entries in a published week are locked. I also show an **unofficial "this week so far"** board, computed in the browser. Options:
- (a) Keep it as is: live feed, official Sunday snapshot.
- (b) Hide amounts until Sunday for a "big reveal" (notes still visible).
- (c) Something else.

Also: is the weekly email announcing the leader **for that week** (current behavior, plus the overall leader as a second line) right, or should the headline be the overall leader?

> Answer:

### A9. What feeds the global "Top 5 categories"?
Right now it counts **only entries shared with at least one group**, anonymously (no user ids are stored in global stats), over the **last 30 days**. Group-specific custom categories are counted as "Other" so their names don't leak. Should private entries count anonymously too? Is 30 days the right window (vs. this week, or all time)?

> Answer:

### A10. App name and domain
The name was **WeBudgeting** (decided 2026-12-09, with the component kit); it is now **CachedOut**. The production origin was `https://webugeting.pages.dev` in `worker/wrangler.toml`. What's the real domain?

> Answer: Name: CachedOut (2026-12-13, replacing WeBudgeting). Domain: `https://cachedout.carterbhorton.com` (2026-12-13), now `APP_ORIGIN`.

### A11. Account deletion, data export, moderation
- **Account deletion: built** (Settings → Delete account). Decisions are in B20–B24 below.
- **Data export**: not built. Since deletion is permanent and instant, do you want a "Download my data" button (JSON or CSV of entries and notes) offered before deleting?
- **Chat moderation**: blocking is built (per user). Reporting, and owners removing a member, are not.
- **Group ownership transfer**: happens automatically when the owner deletes their account (B21), but an owner still can't hand over the group and leave while others remain.

Which of the remaining ones do you want before launch?

> Answer: (partly) "There should also be a delete account in the users account settings. This will delete all of their information... I want them to be able to completely remove all of their data."

### A12. Deletion: instant, or a grace period?
Right now deleting is **immediate and can't be undone**: there's no "undo within 30 days". A grace period is friendlier for mistakes but keeps financial data around longer, which works against why you asked for deletion. I kept it immediate; the confirmation asks for the username and password to make accidents unlikely. Keep it that way?

> Answer:

### A13. Moderation: when may staff read direct messages?
You asked for a dashboard to "investigate direct messages for harassment or other terms of service infraction". Built (B25–B29). What it does now: any moderator can open **any** user's conversations, as long as they write a reason, and every opening is logged. Things to decide before launch:
- **Reports first?** Many apps only let moderators read a conversation after one of its two people reports it. There's no "Report" button yet. Want one, and should review be limited to reported conversations?
- **Terms of Service and Privacy Policy** must say that messages can be reviewed by moderators, when, and that reviews are logged. The Messages page already shows a short notice to that effect.
- **Group chats** aren't in the dashboard yet (only DMs). Add them?
- **Warnings and temporary suspensions** aren't built: suspensions last until lifted.

> Answer:

### A14. Audit log vs. "delete all my data"
The audit log keeps who did what to whom: usernames, the reason, and the first 200 characters of any message a moderator removed. It is **not** erased when an account is deleted, because enforcement records are usually kept (e.g. to show why someone was banned). That conflicts with A11's "completely remove all of their data". Options: keep it as is (and say so in the Privacy Policy), keep it for a fixed time (e.g. 1 year), or replace a deleted user's name with "deleted user" in old entries. Which?

> Answer:


### A15. Onboarding: who sees it, and how firmly?
Built (docs/ONBOARDING.md, `/welcome`). My defaults:
- **New accounts** go straight into the 6-step flow after sign-up, but every step has Skip and there's a "Skip setup" link.
- **Existing accounts** ("legacy") are never forced; they get a dismissible "Personalize your account" card.
Want existing users pushed into it once instead, or new users allowed to land on the dashboard first?

> Answer:

### A16. What should onboarding answers change beyond suggestions?
Right now answers drive: the 3 suggested hustles, the weekly goal on the dashboard, skills on the profile (if shown), and the site's look. Ideas I didn't build yet; which do you want?
- Pre-select the suggested category on the "log earnings" form.
- Tips or starter guides per hustle (needs content written).
- "Find people with similar skills" (would need skills to be searchable, which is a privacy trade-off).
- Use the motivation answer to set the dashboard's tone (e.g. streaks for "build a habit", the leaderboard first for "compete").

> Answer:


### A17. Light theme and accent colors
The kit is dark only, so I drew a **light theme in the same system** (Paper background, white cards, the deep Sea for buttons and links) and **five more accents** in the kit's deep + glow style (teal, green, purple, orange, pink), with Sea as the default. Keep all six, cut to fewer, or have the light theme and accents redrawn in the kit itself?

> Answer:


### A18. Who else is hidden or protected?
Only the **owner** is hidden from username lookups (profile and friend requests); admins and moderators can still be found. Should admins be hidden too? Also, the staff-name check covers usernames and display names but not **group names** (someone could name a challenge "CachedOut Support"). Add it there too?

> Answer:

### A19. Moderating your own disputes
A moderator can review and remove messages in a conversation **they're in** (for example one where they're being harassed). That's how it worked before; I kept it. Should their own cases go to another moderator instead? Related: reports about the **owner** can't be closed by anyone (nobody outranks them, and staff don't see reports about themselves).

> Answer:

### A20. Report emails
Every moderator, admin and the owner gets an email for **every** report, whether or not they opted into emails. With many reports that's a lot of mail. Want a daily digest instead, an opt-out for staff, or only moderators (not admins/owner)? Also: staff can't yet remove a reported **group chat** message (only DMs), see A13.

> Answer:

---

### A21. Streaks
The homepage brief listed "goals and streaks", but the app has **weekly goals only**: no streaks. The homepage says "Weekly goals" so it doesn't promise anything unbuilt. Do you want streaks? If so, a streak of what: days with an entry, weeks that hit the goal, or weeks in a group's top 3?

> Answer:

### A23. Budget tab: "vs Friends"?
The flow redesign's Budget tab has a **vs Friends** view: your spending per category as a % of your budget, next to your friends' average. This needs a new Worker endpoint and a privacy rule: probably only friends whose "Spending totals per category" includes **friends** count toward the average, and only once at least 3 do, so no one's numbers can be worked out. **Not built**: Carter asked for the new navigation first (2026-12-15). Build it?

> Answer:

### A22. ~~Budget challenges~~ **Decided 2026-12-14: designed, not built yet**
A second challenge type that ranks by **% of a non-essential budget left**, not by money earned. Today's type becomes the **Hustle challenge**. The app also gains personal budgeting: a spending log (essential and non-essential), recurring bills, private income and a monthly overview. Full spec: `docs/BUDGET_CHALLENGE.md`. Receipt scanning is v2; research is in `docs/RECEIPT_SCANNING.md`.

Key calls: honor system with days logged on the board; days before a late joiner joined count as spending the full daily allowance (unlogged days did too until B64: they now count $0); no skip or pass days; budgets lock at start; every spending entry counts in every active budget challenge; spending never feeds public stats.

Small defaults chosen during design (change any you like):
- A month is 365.25 / 12 days when converting a monthly budget to a daily allowance.
- ~~An unlogged day counts as the daily allowance **or** its counting recurring spending, whichever is higher.~~ Replaced by B64: an unlogged day counts its recurring spending only.
- The check-in button says "No counted spending today", since essentials may still have been logged.
- Personal subcategories are capped at 30 per user, the same as group categories.

## Part B: Small decisions I made (change any you like)

| # | Decision | Where |
|---|---|---|
| B1 | **Strong password:** at least 12 characters (max 128), with upper, lower, number and symbol. No character repeated 4+ times in a row, no common passwords, and it can't contain the username or the email name. The checklist updates live in the UI using the same rules. | `shared/password.ts` |
| B2 | **Password hashing:** PBKDF2-SHA256 at 100,000 iterations (the most Workers allows), done in the Worker so the Durable Object only stores the hash. Argon2id would need a WASM module. Want it? | `worker/src/crypto/password.ts` |
| B3 | **Usernames:** 3–20 characters, letters/numbers/underscore, must start with a letter, case-insensitive unique, shown as `@name`, reserved words blocked, **can't be changed**. | `shared/username.ts` |
| B4 | **Encryption at rest:** every Durable Object value is AES-256-GCM encrypted with a key unique to that object (HKDF from one `MASTER_KEY` secret). Storage keys (ids, dates) stay readable for lookups. Usernames appear in registry key names because they're public anyway. Emails and Google ids are stored only as HMAC "blind indexes" for lookup, and the email itself is encrypted inside the user's record. | `worker/src/storage`, `docs/SECURITY.md` |
| B5 | **Sessions:** signed HttpOnly + Secure + SameSite=Lax cookie, 7 days. Every signed-in request also checks the account still exists and the cookie's session version is current. **A password reset signs out every other device** (their open chat screens drop to sign-in within seconds), deleting the account ends all sessions, and **Settings → Log out of all devices** ends every session including the current one. | `worker/src/auth/session.ts` |
| B6 | **Login throttling:** 5 wrong passwords lock the account for 15 minutes. | `worker/src/services/lockout.ts` |
| B7 | **Google sign-in never auto-links** to an existing account with the same email (that would allow account takeover). Users sign in with their password, then link Google in Settings. | `worker/src/app.ts` |
| B8 | **Group length:** 7 days to 24 months, chosen in days, weeks or months. Start date today or later. | `shared/time.ts` |
| B9 | **Limits:** 50 members per group, 25 groups per user, 30 custom categories per group, 500-character notes, 2,000-character chat messages, 10 chat messages per 10 seconds. | `shared/validation.ts` |
| B10 | **Any member** can add a custom category to a group (not only the owner). | `group-service.ts` |
| B11 | **One entry can count toward several groups** (checkboxes default to all your active groups). Notes are shared with the group unless "share this note" is unticked. | Dashboard |
| B12 | **Entries lock** once their week's leaderboard is published (no edits or deletes after Sunday 09:00 UTC). Entries can be dated up to 1 day ahead of the UTC date, for time zones. No "edit" yet, only delete and re-add. | `shared/time.ts` |
| B13 | **Archived groups:** after the end date the group is read-only (no entries, no new members, chat read-only) but fully viewable, including a "Final results" board. | `group-service.ts` |
| B14 | **Default categories:** Freelance/Services, Delivery & Rideshare, Reselling & Flipping, Crafts & Handmade, Tutoring & Lessons, Pet Care, Lawn & Yard Work, Odd Jobs & Labor, Content Creation, Online Store, Food & Baking, Other. | `shared/categories.ts` |
| B15 | **Privacy defaults:** everything on the profile is **hidden** from every audience (B54) until the user turns it on. Notes on the profile only show amounts if "total earnings" is public too. | `shared/privacy.ts` |
| B16 | **"Pie chart of income":** I used a labeled bar list (category, bar, amount, %) instead of a pie. Pies are hard to read when slices are close in size, and bars print every value. Easy to swap if you really want a pie. | `web/src/components/CategoryBars.tsx` |
| B17 | **Weekly email** goes only to members who opted in (checkbox at sign-up, changeable in Settings). | `worker/src/cron.ts` |
| B18 | **Cron** runs daily at 09:00 UTC. Sunday runs publish the week; every run refreshes the global top 5 and archives ended groups. A missed run catches up automatically. | `worker/wrangler.toml` |
| B19 | **Global top 5 uses profit** (earned − spent per shared entry, floored at $0). Expense tracking is a per-group setting that locks after the first entry. | `worker/src/app.ts`, `group-service.ts` |
| B20 | **What account deletion removes:** the profile, every entry and note, settings, friends, requests, blocks, group invites and inbox. In every group they were ever in (including ones they left): their entries, their chat messages, and their rows in past weekly and final leaderboards. Every direct-message conversation they had is deleted **for both people**, as you asked. Their username, email and Google account become free to sign up again. | `worker/src/services/account-deletion.ts` |
| B21 | **Groups after a member is deleted:** published leaderboards are re-ranked without them (other people keep their totals; the week's category totals are recomputed without their money). If they owned the group, the member who joined earliest becomes owner. A group with no one left is deleted entirely, invite code included. | `group-service.ts` `purgeUser`, `shared/leaderboard.ts` |
| B22 | **Anonymous app-wide totals:** their shared earnings from the last 60 days (all that's kept) are subtracted from the global top-5 data. The published top 5 updates at the next daily run. | `account-deletion.ts` |
| B23 | **How it runs:** the sign-in, the username and email, and everything in the user's own storage are removed instantly, and every session on every device stops working right away. The rest (groups, other people, conversations) is purged in the background in batches, usually within seconds, and retried every minute until done. This stays within the free-plan limits on requests. | `durable.ts` `UserDO.deleteAccount` |
| B25 | **Staff roles:** user < moderator < admin < owner. Moderators find users, review DMs, remove messages and suspend. Admins also delete accounts, see emails, read the audit log and appoint moderators. The owner (you) appoints admins. Staff only act on lower ranks, never on themselves, and can't change their own role. | `shared/roles.ts` |
| B26 | **Becoming owner:** set the `ADMIN_BOOTSTRAP_TOKEN` secret, sign in, open `/admin`, and enter it. It works only while the app has no owner, so it can't be reused later to take over. (Username lists were rejected for this: someone could register a listed name first.) | `docs/CI.md`, `/api/admin/bootstrap` |
| B27 | **Reasons and audit log:** suspending, lifting, deleting, opening a conversation, and removing a message all need a reason (10–500 characters). Every staff action is logged with who, what, when and why, including each time a conversation is opened. Only admins and the owner can read the log. | `registry-service.ts` |
| B28 | **Suspension:** signs the person out everywhere (closing open chats) and blocks sign-in with "This account has been suspended"; their data is kept and nothing is shown to others. Lasts until lifted. | `user-service.ts` |
| B29 | **Admin deletion** is the same full purge as deleting your own account (B20–B23). Non-staff who visit `/api/admin/*` get "Not found", and the Admin link only shows for staff. | `worker/src/app.ts` |
| B34 | **Staff-lookalike names:** refused for new usernames and display names (not existing ones); normalized for lookalikes and leetspeak; short words like "mod" only as whole words so "modern_mom" is fine. The local demo owner is now `casey`. | `shared/impersonation.ts` |
| B35 | **Report reasons:** harassment or bullying, phishing or a scam, pretending to be staff or someone else, threats or hate, spam, something else (needs a few words). DMs offer "also block". The reported person isn't told who reported them. | `shared/reports.ts` |
| B36 | **Reported text** is kept exactly as written (evidence), treated as plain text everywhere, with links defanged in emails. | `shared/reports.ts`, `worker/src/email.ts` |
| B30 | **Onboarding steps:** what brings you here; skills (up to 10 from a 25-skill catalog in 6 groups, plus 3 of your own); interests, hours a week and an optional weekly goal; 3 suggested hustles; appearance; privacy. Nothing asked that isn't used. | `shared/onboarding.ts` |
| B31 | **Privacy step:** three presets with equal weight (Private, Show my hustle, Open book) plus Customize; **Private is preselected**. Skills get their own switch, off by default. | `shared/onboarding.ts` |
| B32 | **Appearance** is saved on the account (so it follows you between devices): theme system/light/dark (default: follow the device), 6 accent colors, comfortable/compact, reduce motion. | `shared/appearance.ts` |
| B33 | **Suggestions** score each category: an interest counts 3, a skill 2 (1 for a secondary fit). With no answers it suggests easy starters (odd jobs, reselling, delivery). Each suggestion says why. | `suggestHustles()` |
| B24 | **Confirmation:** type your username; accounts with a password must also enter it (wrong guesses count toward the sign-in lockout). Google-only accounts confirm with the username alone. Want a fresh Google sign-in required too? | `account-deletion.ts`, `Settings.tsx` |
| B37 | **Homepage:** `/` is a public page for signed-out visitors; signed-in people go straight to `/dashboard`. The global top 5 hustles card moved from the old home page to the dashboard. The homepage's only numbers are the live app-wide top 5 hustles (same public data as the dashboard card, last 30 days, so it says "this month") and the example leaderboard, which is labeled as an example group. No cursor glow on the dot grid. The December redesign follows the kit's Homepage frames, but follows the device's light or dark theme, says "Weekly goals" (no streaks, see A21), describes privacy as per-entry group sharing and private notes, and leaves privacy/terms out of the footer until those pages exist. | `web/src/pages/Home.tsx` |
| B38 | **Privacy floor on the global top 5:** nothing is published until the last 30 days hold at least 100 shared entries (`MIN_GLOBAL_ENTRIES`). With fewer people logging, a category total is close to one person's earnings. The Worker enforces it, so the public API returns an empty list until then; the homepage hides the section and the dashboard card says why. Snapshots saved before the floor existed are never served. | `global-stats-service.ts` |
| B39 | **Challenge type at creation:** the Type step preselects nothing (you click Hustle or Budget). A type is greyed out with "Coming soon" only while it has no rules step (both are creatable now). A create request with no `type` (older clients) makes a hustle challenge. | `shared/challenge.ts`, `CreateGroup.tsx` |
| B40 | **Where the type shows:** "Hustle challenge" / "Budget challenge" appears on the dashboard group list, the group page header and the create flow. The invite (join) page shows it too, with a budget challenge's rules sentence. | `Dashboard.tsx`, `GroupPage.tsx` |
| B41 | **Monthly overview:** "income" is hustle earnings plus private job / other income; "spent" is spending entries plus hustle costs (the earnings ledger's "Spent" field), which show as their own **Hustle** category and as a third part of the essential / non-essential split. Months are calendar months in the browser's local dates. | `shared/overview.ts` |
| B42 | **Savings rate** = (income − spent) ÷ income for the month. It can go negative. With **no income** that month it shows "—" and "No income logged this month" instead of a number (dividing by zero has no honest answer). | `shared/income.ts` `savingsRate` |
| B43 | **Job / other income** is logged on the Spending page, not the dashboard. It is left out of every hustle number (dashboard totals, weekly goal, category bars, public profile); the API refuses it if any group is selected. | `shared/income.ts`, `worker/src/app.ts` |
| B44 | **Repeating spending:** monthly on a day (29–31 fall on the last day of shorter months) or weekly on a weekday; up to 50 per user. A rule starts today or later (no back-filling). The daily 09:00 UTC run creates entries dated by the UTC calendar; a rule due today logs today's entry as soon as it's saved. After missed runs it catches up, even into weeks already published (the money was still spent). Deleting a created entry doesn't bring it back; removing a rule keeps the entries it already made. | `shared/recurring.ts`, `spending-service.ts` |
| B45 | **Fast logging:** "Same as last time" repeats your last entry *in the chosen category* (amount, subcategory, note), ignoring repeating entries. Recently used categories come first, then the fixed order. | `web/src/pages/Spending.tsx` |
| B46 | **Budget rules at creation:** what counts defaults to **non-essentials**; "custom" needs at least one ticked base category. The **period is group-wide** even with personal budgets (members choose only the amount), so every row on the board is comparable per week/month. With personal budgets the owner enters their own amount on the Rules step. A budget follows the entry limits ($0.01 to $1,000,000). Earnings entries can't be shared with a budget challenge (the API refuses them and the dashboard leaves budget groups out). | `shared/budget-group.ts` |
| B47 | **Budgets when joining:** with personal budgets, the invite page (and the friend-invite Join button) asks for your amount before you join; the group sees it. Members can change it until the challenge's start date (UTC); a late joiner's budget is fixed as they join. The owner can change the shared amount and the period until the start, and what counts until the group's first spending data (B49). Shared vs. personal never changes after creation. | `budget-group-service.ts` |
| B48 | **Group subcategories:** the owner adds them (name 2-32 characters, up to 30); they can't be renamed or removed yet. A different counts setting is chosen when adding one, and only before the group's first spending data; afterwards new ones follow their category. When logging, the subcategory menu lists your private ones and your active budget challenges' ones (labeled with the challenge); you pick one at most. The entry stores its base category plus which challenge's subcategory it was, and only that challenge uses the subcategory (its counts setting and its name on shared entries); your other challenges and your own views see the base category. If the subcategory no longer exists there, the base category applies. | `shared/budget-group.ts`, `Spending.tsx` |
| B49 | **A budget challenge's "first entry"** (which locks what counts and subcategory overrides) is the first day the group stores with anything in it, from any member: a counting amount (recurring entries included), a day they logged spending in any category, or a check-in. It only happens on or after the start date, since earlier days aren't sent. Deleting that spending later doesn't unlock it. | `budget-group-service.ts` |
| B50 | **Spending reaching a budget challenge:** every change re-sends the whole day to each of your active budget challenges (no per-group opt-out, per the spec). "Logged" is sent for a day you entered spending in any category, essentials included, since days logged is on the board; the essential amounts are not. A group refuses days in weeks it has published: a repeating entry that catches up into a published week (B44) stays in your own views but never changes a published result. Days before you joined aren't sent (they count as the full allowance). A failed send is logged and retried by the next change to that date, not queued. | `services/budget-sync.ts` |
| B51 | **Budget group page:** the header shows the rules sentence; the Leaderboard tab has a live board with **This week so far** and **Whole challenge** tabs (through today, today at its spending so far); the Activity tab lists shared entries and the group's counting totals per category (a group subcategory shows as "Boba (Coffee & snacks)"), visible to members by default per §9; a member who hides them (B56) adds to "Not split by category" instead. Members' budgets show on the Members tab. Hustle-only parts (earnings feed, profit toggle, hustle categories) are hidden in budget groups. Join dates are UTC dates. | `GroupPage.tsx`, `lib/budget-board.ts` |
| B52 | **Budget snapshots and emails:** published with hustle snapshots (Sunday 09:00 UTC, catching up after missed runs), from the days the group holds at that moment; days with nothing entered count $0 (B64; was the full allowance). The email's subject matches hustle groups; its body is the leader line ("@alice finished 34% under budget.", or "No leader this week: everyone finished at or over budget."). A member who left before a publish isn't on that board; their days stay stored (like hustle entries) but aren't scored. | `group-service.ts` `tick`, `email.ts` |
| B53 | **Account deletion in budget challenges:** the person's days, budget and shared entries go, and published budget boards (weekly and final) drop their row and re-rank the rest, including the leader. If they owned the group, the longest-standing member takes over, as in hustle groups. What counts stays locked even if they were the only one with spending data (B49). They are taken off the daily recurring-entries list at once. Nothing about spending ever reached global stats, so there is nothing to subtract there. | `budget-group-service.ts` `purgeUser`, `registry-service.ts` |
| B54 | **Privacy audiences:** every profile item (the existing ones too) has three checkboxes: **group members** (anyone in a challenge with you right now, hustle or budget), **friends**, **public profile**. Public includes the other two, so they are ticked and locked while it is on. Settings saved before this read as before: an item that was on is shown to everyone, an item that was off to nobody (converted on read, no data migration). Someone you blocked sees only your @username, even for public items. Your own profile shows you the public view (a preview), not what friends see. Onboarding presets and "Customize" set the public column only. | `shared/privacy.ts`, `Settings.tsx` |
| B55 | **Budget privacy items:** budget-challenge standings, spending totals per category, no-spend streak and savings rate, each per audience like B54. All start private except **spending totals for group members**, which starts on: that is how §9's "visible to the group by default" fits "defaults private" (the group audience of that one item is on by default, and you can untick it). No setting can hide what members of a budget challenge always see (your budget, % used and $ spent). Onboarding presets don't change budget items. | `shared/privacy.ts`, `Settings.tsx` |
| B56 | **Hiding your split from groups:** with "Spending totals per category" off for group members, the Worker sends each budget challenge only your day's counting total (filtered before it leaves, like essentials), so the board still scores you and members still see $ spent. Turning it off also strips the split the groups already hold, **published weeks included**; turning it back on resends only days still open (the last two weeks, minus published ones), so published days stay as totals. Entries you tick "Share this" still show their category in the feed (that's a per-entry choice). If the resend fails it is logged; the next change to a date resends that date. | `shared/budget-group.ts`, `services/budget-sync.ts` |
| B57 | **Budget items on profiles:** **standings** are your row (rank of N, % left so far) on each current budget challenge's latest published board, or its final results; before the first Sunday nothing shows; showing them reveals those challenges' names. **Spending totals** are this calendar month's non-essential spending per base category (fixed categories: your private essential override doesn't apply, never essentials, hustle costs, income or subcategory names); only friends and public apply here, since the group-members box means the split inside challenges (B56). **No-spend streak** is consecutive days with a check-in and no non-essential spending, ending today or, until today has one, yesterday. **Savings rate** is this month's rate from the Spending page's overview (B42), as a percentage only; with no income this month it is left out. Months and days are UTC on profiles (the server can't see your time zone). "Group members" means anyone in a challenge with you right now, hustle or budget. | `services/user-service.ts`, `Profile.tsx` |
| B58 | **Signed out, the look resets** (Carter, 2026-12-14): signing out, a session ending, or a visit with no session puts the page back on the default look (follow the device, Sea accent) and clears the look this device remembered, so the next person on a shared computer doesn't get the last account's colors. Signed in, the account's look still loads before /me answers. | `web/src/auth.tsx`, `lib/appearance.ts` |
| B59 | **Back-dating private budgeting** (Carter, 2026-12-14): spending and job / other income can be logged or deleted from **90 days back** to one day ahead, published weeks included (was: locked once the week published). Challenges never change: a budget challenge refuses days in weeks it has published, so a late entry shows only in your own views (overview, savings rate, no-spend streak). **Check-ins stay locked** once their week publishes, so a broken streak can't be rebuilt. Hustle earnings are unchanged. The 90 days may grow with bank connections. | `shared/time.ts` `validatePersonalEntryDate`, `spending-service.ts` |
| B60 | **Section panel** (Carter, 2026-12-14): Dashboard, Spending, Settings, Friends and group pages show one section at a time, picked from a side panel next to the top menu (which stays). The section is in the URL (`?section=`, group pages keep `?tab=`), so Back, refresh and links work. Dashboard and Spending open on an **Overview** (the stat tiles); the others on their first section, except Friends opens on Requests when someone is waiting and Settings on Sign-in methods after linking Google. Pending challenge invites stay above the panel on the dashboard. Wide screens: the panel collapses to a strip of two-letter monograms (there's no icon set yet), remembered on the device. Phones (700px and under): a "☰ section" button opens it as a drawer. Settings' profile fields and privacy became separate sections with their own Save. Profile, Messages and Admin are unchanged. | `components/SectionPanel.tsx` |
| B61 | **Navigation: tab bar + ＋ Log** (Carter, 2026-12-15, from the "CachedOut flow redesign" design, Model A): the top menu is replaced, for signed-in people, by five tabs: **Home** (`/dashboard`), **Challenges** (`/challenges`, new), **＋ Log**, **Budget** (`/spending`) and **Me** (`/me`, new). Phones get a bottom tab bar with Log raised in the middle; wide screens (over 700px) get a left sidebar with Log as the first button. **Me** holds your profile, Friends, Messages, Settings, Admin (staff only) and Sign out; its tab shows a count of friend requests and challenge invites waiting. **＋ Log** (or the N key, unless you're typing) opens a sheet that first asks what you're logging, with icons: Spending, Earnings, Income or No spend today. After saving, it shows your place on each live challenge that kind of log can move ("Down to #2 of 2", the nearest rival), with a link to the full leaderboard. Hustle boards compare this week; budget boards compare the challenge so far, both unofficial until Sunday. Dashboard's "Log earnings" and "Your challenges" sections moved to ＋ Log and Challenges. **Home pins your first live challenge** (your rank, you and your neighbors on the board, "Full leaderboard →"), refreshed after every log; other live ones are a link to Challenges. Signed-out pages keep the top bar. The section panel (B60) stays inside pages. | `components/AppNav.tsx`, `components/LogSheet.tsx`, `lib/standings.ts` |
| B62 | **Monthly budget** (Carter, 2026-12-15): one private amount for every calendar month, set or removed on Budget → Overview. It's compared with the month's spending as the overview counts it (all spending entries, essentials included, plus hustle costs). Home shows what's left, a bar, the days left (today included) and **on pace** / **over pace** (spent more than the share of the month that has started) / **over budget**. With no budget set, Home shows the month's spending and a link to set one. Only you see it: never a challenge, your profile or app stats. Stored encrypted under `monthbudget`. | `shared/monthly-budget.ts`, `components/MonthlyBudget.tsx` |
| B63 | **Challenge page: vertical bars** (Carter, 2026-12-15, from the "CachedOut flow redesign" design's vertical-bar boards): a challenge page now opens with tiles (days left, your rank of N, your lead over the next person or how far behind the person above you are, and for budget challenges what's left of your budget this week), then the live board as **vertical bars, rank 1 on the left**, with recent activity and the rules beside it on wide screens. **Hustle** bars are this week's earnings (or profit), higher is better. **Budget** bars are **% of each member's own budget used** (so shared and personal budgets compare), lower is better, with a dashed line at 100% and over-budget bars in red; the This week / Whole challenge switch stays. Once a challenge ends the bars show the final results. Up to 4 members every bar shows its value, avatar and name; with more, values, names and avatars appear only when the chart is wide enough, an **Around you** list (expandable to everyone) gives the numbers, and past 16 members on a phone the chart scrolls sideways inside its card. "Full table" under the chart keeps every column (days logged, no-spend days). Official past weeks and final results keep their tables in **Past weeks** (old `?tab=leaderboard` links land there); Activity, Chat and Members stay as sections. | `lib/challenge-board.ts`, `components/VBarBoard.tsx`, `pages/GroupPage.tsx` |
| B64 | **No missed-day penalty** (Carter, 2026-12-25): a budget-challenge day with nothing entered counts **$0** (recurring entries still count), on the live board and in the Sunday snapshot. It was the full daily allowance, which made the live board show unentered days as spent and punished entering a week at once. Spending can be entered for any earlier day of the current week, and reaches every budget challenge, until the week publishes Sunday 09:00 UTC; finalization is unchanged, and a later entry for a published week stays in your own views only (B59). Trade-off: someone who never logs now looks like a perfect saver; **days logged** on the board is what shows it. **Open:** days before a late joiner joined still count as the full allowance (kept, since nothing could be entered for them in the challenge); "No spend today" check-ins are still today only. Publishing at 09:00 UTC is Saturday 11pm in Hawaii, so the "enter Saturday night" habit misses the cutoff there. | `shared/budget.ts` `scoreMember` |
| B65 | **Entering a week at once** (Carter, 2026-12-25): the spending form (Spending page and ＋ Log) has one-tap **Day** buttons for this week so far (Sun … Today); the date field still reaches 90 days back. The picked day stays for the next entry, also after "Log another", and the confirmation names it ("… for Mon, Dec 7"). A past day says whether it still counts in challenges (until Sunday 09:00 UTC) or only in your own budget. Income and earnings forms are unchanged. | `web/src/pages/Spending.tsx` `SpendingForm` |
