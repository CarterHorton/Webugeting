# Budget challenge: spec

Status: **designed, not built** (decided 2026-12-14 in a design session with Carter). Read this before writing code. Open questions go in `QUESTIONS.md`; this file records what was decided.

## Summary

CachedOut gets a second challenge type. The existing type (rank by money earned from side hustles) becomes the **Hustle challenge**. The new **Budget challenge** ranks members by how much of a non-essential spending budget they *didn't* spend. Income never affects standing.

To support it, the app also becomes a small **personal budgeting app**: you can log all your spending (essential and non-essential), recurring bills and private income, and see a monthly overview, whether or not you're in any challenge.

## Glossary

| Term | Meaning |
|---|---|
| **Hustle challenge** | Today's challenge type. Every existing group becomes one. Unchanged except for the label. |
| **Budget challenge** | The new type: rank by % of budget left. |
| **Earnings ledger** | Today's per-user entry log (`PrivateEntry`). Gains a private income type. |
| **Spending ledger** | New per-user log of spending entries, separate from earnings. |
| **Base category** | One of the fixed app-wide spending categories. Each is essential or non-essential. |
| **Subcategory** | A category under a base category, made by a group owner (group subcategory) or by a user for themselves (personal subcategory). |
| **Counting spending** | Spending in categories the challenge counts (default: non-essential). Only this affects the score. |
| **Daily allowance** | A member's budget converted to a per-day amount. |
| **Check-in** | A one-tap "No counted spending today" mark for a day. |
| **Logged day** | A day with a spending entry the user entered themselves, or a check-in. |
| **No-spend day** | A day with a check-in and no counting spending. |

## 1. Challenge types and creation

- Every group has a `type`: `"hustle"` or `"budget"`. Existing groups are `"hustle"`. The type is chosen at creation and never changes.
- Creating a challenge becomes a **4-step flow** instead of one form, with Back/Next that keeps your answers:
  1. **Type**: two large cards, Hustle and Budget, one line each.
  2. **Basics**: name, description, start date, length (as today: 7 days to 24 months).
  3. **Rules**:
     - Hustle: "Track expenses and rank by profit" (today's setting).
     - Budget: what counts (§4) and the budget (§5).
  4. **Review**: a plain summary sentence (e.g. "Everyone gets $300/month for non-essentials; ranked by % left") and Create. Then the invite link, as today.
- Everything else about groups is shared by both types: invite links, friend invites, group chat, member limits, the Sunday 09:00 UTC weekly publish, entries locking once their week is published, and read-only archives with final results.

## 2. Ledgers

### Earnings ledger (existing)
- Unchanged for hustle entries, including the inline **"Spent"** field in profit groups (hustle costs stay where they are; no migration).
- New entry type **"Job / other income"**: private only, dated like spending entries (at most 90 days back, not locked by published weeks). Never shared with any group, never on profiles, never in global stats. It feeds only the owner's personal budgeting views.

### Spending ledger (new)
- A spending entry has: amount (cents, same limits as earnings: $0.01 to $1,000,000), date (up to one day ahead and at most 90 days back; not locked by published weeks, since a challenge refuses days in weeks it has published, so a late entry never changes a result; decided 2026-12-14), base category, optional subcategory, optional note, a **"share this"** checkbox (off by default), and whether it came from a recurring rule.
- **Hustle costs** logged in the earnings ledger's "Spent" field also appear in the spending views, labeled **Hustle**. They are personal-budget data only; they never count in budget challenges.
- **Every spending entry counts in every active budget challenge the user is in.** There are no per-group checkboxes (unticking a group would be a way to hide a purchase). "Share this" controls only whether the entry's details appear in the group's activity feed.

### Recurring entries
- A user can set a spending entry to repeat (e.g. rent on the 1st of each month). The app creates the entries automatically.
- Automatic entries **count as spending** (in a challenge, if their category counts) but **do not make a day a logged day**. Otherwise a recurring $1 entry would satisfy logging forever.

### Check-ins
- One check-in per day covers every challenge. It follows the same date rules (UTC, 1-day grace for time zones) and the same lock (no changes once the week is published).
- Button wording: **"No counted spending today"** (a user may still have logged essentials that day).

## 3. Spending categories

### Base categories (fixed, app-wide)

| Essential | Non-essential |
|---|---|
| Housing (rent / mortgage) | Dining & takeout |
| Utilities | Coffee & snacks |
| Insurance | Shopping |
| Groceries | Entertainment |
| Transportation (gas, transit, car payment) | Subscriptions |
| Healthcare | Hobbies |
| Debt payments | Travel |
| Childcare | Gifts |
| | Personal care |
| | Other |

- **The category decides whether spending is essential.** Users don't mark individual entries (that would let someone call every coffee essential).
- **Private override:** in their own budgeting views, a user may treat a base category differently (e.g. count Healthcare/gym as non-essential for themselves). This never affects a challenge.

### Subcategories
- **Group subcategories:** only the **owner** of a budget challenge can add them, at any time, each under a base category (e.g. "Boba" under Coffee & snacks).
  - A new subcategory inherits its parent's counts / doesn't-count setting.
  - Giving it a *different* setting from its parent is allowed only before the group's first entry.
  - Members picking that subcategory still store the base category, so the entry shows as "Coffee & snacks" in their other groups and personal views.
  - Limit: 30 per group (same as today's custom categories).
- **Personal subcategories:** any user can add their own, private, under a base category (e.g. "Gym" under Healthcare). Groups only ever see the parent. Limit: 30 per user.
- Spending categories are separate from hustle (earnings) categories.

## 4. What counts toward the score

Chosen by the owner in step 3, **locked at the group's first entry** (like the profit toggle today):

- **Non-essentials only** (default)
- **Everything**
- **Custom**: tick base categories (e.g. "only Dining & takeout and Coffee & snacks" for a no-takeout month)

## 5. Budgets

- The owner picks **one shared budget** (same amount for everyone) or **personal budgets** (each member sets their own when joining).
- A budget is an amount plus a period: **per week, per month, or for the whole challenge**.
- It is converted to a **daily allowance**: week = 7 days, month = 365.25 / 12 days, whole challenge = the challenge's length in days. All money is calculated in whole cents; round only the final totals.
- Budgets **lock when the challenge starts**, or when a late joiner joins. No edits after that (raising your budget later is the obvious way to cheat).

## 6. Scoring

For one member over a period (a week, or the whole challenge so far):

- **Budget** = daily allowance × number of days in the period.
- **Spent** = the sum over each day of:
  - days **before the member joined**: the daily allowance (assumed spent in full);
  - every other day: that day's counting spending, recurring entries included. A day with nothing entered counts **$0** (changed 2026-12-25, QUESTIONS B64; it was the daily allowance), so a week can be entered all at once, back-dated, before Sunday.
- **% left** = (budget − spent) ÷ budget. **It can go negative** (−20% means 20% over budget).
- There are **no skip days or pass days**. Every day of the challenge counts.
- **Live ("this week so far") board:** covers days up to today, each at the spending entered so far.
- **Official weekly snapshot:** published Sunday 09:00 UTC like hustle snapshots, from the spending entered by then; the week then locks for the challenge. Spending entered later for that week stays in the member's own views and never changes the result.

### Ranking
- Rank by % left, highest first. **Tiebreaker: more no-spend days.** Still tied: shared rank and co-leaders, using the existing "1224" ranking.
- **Weekly leader:** rank 1 *and* % left above 0%. If everyone was at or over budget, the week has no leader, and the Sunday email says so.
- The Sunday email for budget groups names the leader and how far under budget they finished (e.g. "34% under budget").

## 7. Leaderboard UI

- Columns: rank, name, **budget bar with % left**, **$ spent / $ budget**, **days logged**, **no-spend days**.
- Tabs: **this week** and **whole challenge**.
- **Over budget (per row):** when a member's % left goes below 0, that row's bar turns red and **cracks** where it passes 100%. The overflow breaks out of the bar's track into the card's padding and grows with how far over they are, **capped before it covers any content** (names, numbers, the next row).
  - It animates **once**, the first time you see the row over budget, and again only if the row gets worse. Otherwise it stays in its broken, red final state.
  - With **reduce motion** (Appearance setting): no movement, just the final state.
  - Color is never the only signal: the value reads "−20%" and the row is labeled "over budget".

## 8. Honesty

- **Honor system.** Missing a purchase can't be detected without bank access, which costs money and would hold users' bank logins. Neither is acceptable.
- What keeps it honest: **days logged** is on the board and budgets are visible to the group. Days with nothing entered count $0 (B64), so a member who never logs looks like a perfect saver; the days-logged column is what shows it.

## 9. Privacy

- **Always visible to the members of a budget challenge you're in:** your budget amount and % used (the game needs them; visible budgets are also what keeps people from padding them). Because of that, $ spent is shown too (§7).
- **Visible to the group by default:** your spending **totals per category** (counting categories only). Individual entries appear in the group feed only when "share this" is ticked.
- **Never shown to a group:** essential spending (unless the group counts everything), income, notes on unshared entries, personal subcategory names.
- **User settings** control everything else, per item, across three audiences: **group members / friends / public profile**. This adds the "friends only" level left open in QUESTIONS.md A3. Items: budget-challenge standings, spending category totals, no-spend streak, savings rate. Defaults: private, except the always-visible minimum above.
- **Spending never leaves the user and their groups.** It feeds no global or homepage stats.
- **Account deletion** also removes the spending ledger, recurring rules, check-ins, personal subcategories and private income, and removes the person from budget snapshots (re-ranking the rest), like `removeFromSnapshot` does for hustle groups.

## 10. Personal budgeting views

| Phase | Features |
|---|---|
| **v1** | Monthly overview: spent vs. income, **savings rate**, essential vs. non-essential split, category bars. Recurring entries. |
| **v1.5** | Personal monthly budgets per category with warnings ("80% of Dining used"). Month-to-month trends. |
| **v2** | Receipt scanning (`docs/RECEIPT_SCANNING.md`). CSV import of bank statements. |

v1 logging must be fast without OCR: a large amount field, recently used categories first, and "same as last time".

## 11. Where the code goes (per CLAUDE.md)

- **`shared/`** (pure, tested): spending categories and essential flags, subcategory validation, budget → daily allowance, the scoring and ranking in §6 (a budget counterpart to `shared/leaderboard.ts`), snapshot building and removal, privacy rules for the new items.
- **`worker/src/services/`**: the spending ledger, recurring rules and check-ins in the user's service; budget settings, group subcategories and budget snapshots in `group-service.ts` (or a sibling service if it grows too big). `durable.ts` stays a thin adapter.
- **Storage:** everything goes through `EncryptedStore`. Storage key names hold only ids and dates (no categories, amounts or notes).
- **Browser:** the live board and the personal overview are computed in the browser from data the user can already see (as `web/src/lib/stats.ts` does); the Worker re-validates and computes official snapshots.
- **Cron:** the existing daily run also creates due recurring entries and publishes budget snapshots on Sundays.

## 12. Tests that must exist

- Allowance conversion for week / month / whole challenge, including cent rounding.
- Scoring: late joiner, a past day with nothing entered ($0), an unlogged day with a counting recurring entry, logged day, a week entered at once, negative % left.
- Recurring entries never make a day logged.
- No-spend day needs a check-in and zero counting spending.
- Ranking tiebreaker on no-spend days; no leader when everyone is ≤ 0%.
- "What counts" and subcategory overrides lock at the first entry; inherited settings for later subcategories.
- Every spending entry counts in every active budget challenge; "share this" only affects the feed.
- Essentials, income and personal subcategory names never reach a group, profile or global stats.
- Account deletion purges all new data and re-ranks budget snapshots.
- Over-budget row: animation skipped with reduce motion; overflow capped.

## Build order (suggested; one commit per step)

1. Label existing groups as Hustle challenges and split creation into the 4-step flow.
2. Spending categories, spending ledger, check-ins, and the personal monthly overview.
3. Private "Job / other income" entries and savings rate.
4. Recurring entries.
5. Budget challenge creation rules (what counts, budgets) and group subcategories.
6. Budget scoring, live board and Sunday snapshots and emails.
7. Over-budget row animation.
8. Privacy settings for the new items (adds the friends audience).
9. Account deletion coverage for all new data.
