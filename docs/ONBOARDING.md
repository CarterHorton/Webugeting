# Onboarding: design

Goal: a new account should feel like *theirs* within a minute: it knows why they're here, what
they're good at and what they want to try, it looks the way they like, and it shows only what
they chose to share. Built end to end: the screens are at `/welcome` (`web/src/pages/Onboarding.tsx`),
drawn from the WeBudgeting component kit. Locally, `npm run seed` creates **riley**, a brand-new
account, so signing in as riley starts the flow.

Screens, mapped to the kit: choice cards (motivation, privacy presets), filter chips (skills,
interests), the segmented control (hours, theme, density), the amount input (weekly goal), the
tinted balance card (top suggestion, look preview) and the goal ring (the dashboard's weekly goal).
The kit had no step indicator or selectable cards; those are new, in the same style.

## What the research says (and how it shaped this)

- **Ask a few questions right after sign-up, and use every answer.** Personalization questions
  raise completion only when the answers visibly change what users see next. Every question below
  feeds something on screen: suggestions, the dashboard goal, the profile, or the site's look.
- **Ask about goals first, and let users set a small commitment.** Duolingo opens with "why are
  you learning?" and a daily goal; the goal becomes something the app can track and celebrate.
  Here: "What brings you here?", then an optional weekly earnings goal.
- **Every step is skippable, with visible progress.** Forced, long setups are the most common
  onboarding failure. Each step has Skip, the flow shows "step 2 of 6", and you can quit and
  resume later (state is saved per step on the server).
- **Privacy: protective defaults, equal-weight choices, changeable later.** The EFF and
  privacy-by-default guidance: start with the most private setting, show options with equal
  visual weight (no nudging toward "public"), explain each in plain words, and make the same
  controls reachable in Settings.
- **Don't collect what you don't use.** No birthday, location, income or phone. Skills and
  interests are optional and private unless the user shows them.

Sources: Appcues "Personalizing user onboarding", Segment "User onboarding flow best practices",
Appcues/GoodUX "Duolingo's user onboarding", EFF "Designing Welcome Mats to Invite User Privacy",
Smashing Magazine "Privacy UX" series.

## The flow (6 short steps)

| # | Step | Asks | Used for |
|---|---|---|---|
| 1 | `motivation` | What brings you here? One tap: earn extra money, test a business idea, build a habit, compete with friends, just exploring. | Tone of tips and the dashboard's headline. |
| 2 | `skills` | What are you good at? Up to 10 from a grouped list (Creative, Hands-on, Tech, People, Care & teaching, Selling & business), plus up to 3 of their own. | Hustle suggestions; optional profile badges. |
| 3 | `interests` | Which side hustles interest you? (the app's categories), hours a week to spare, optional weekly earnings goal. | Suggestions; dashboard goal progress; default category on the entry form. |
| 4 | `suggestions` | Shows 3 hustles picked from steps 2–3 with the reason ("you're good at writing and design"). Nothing to fill in: "Sounds good" moves on. | The "aha": the answers already did something. |
| 5 | `appearance` | Make it yours: theme (system, light, dark), accent color (6 choices), density (comfortable, compact), reduce motion. Live preview. | The whole site's look, on every device they sign in to. |
| 6 | `privacy` | Who sees what: three presets with equal weight, **Private** preselected; "Customize" opens the individual switches; weekly email on or off. | Public profile visibility. |

Then a short "You're set" screen leads to the dashboard. Skipping everything is one click
("Skip setup") at any point; skipped steps can be done later from Settings.

**Privacy presets** (the user picks one; Private is the default):
- **Private:** nothing on your public profile but your @username.
- **Show my hustle:** display name, bio, skills, and the earnings-by-category chart (no amounts).
- **Open book:** everything, including total earnings and recent notes.
- **Customize:** the individual switches (same as Settings).

**Existing accounts** aren't sent through the flow. They get a dismissible "Personalize your
account" card instead (QUESTIONS.md A15).

## Backend (built)

- `shared/onboarding.ts`: skill catalog, motivations, hours bands, step list, validators for each
  step, privacy presets, and `suggestHustles()` (skills + interests → top categories with reasons).
- `shared/appearance.ts`: theme, accent, density and reduce-motion choices, with validation.
- `UserService`: stores the hustle profile (encrypted, like everything) and onboarding progress;
  `Me` carries `appearance` and `onboarding` (`status`, `nextStep`) so the app can theme itself and
  decide whether to show the flow before any other request.
- New privacy switch `showSkills` (off by default) controls skills on the public profile.

### API

| Method | Path | Does |
|---|---|---|
| GET | `/api/me/onboarding` | Progress, saved answers, appearance, privacy and current suggestions. |
| PUT | `/api/me/onboarding/:step` | Saves one step's answers and marks it done. Works after onboarding too (Settings reuses it). |
| POST | `/api/me/onboarding/:step/skip` | Marks a step skipped. |
| POST | `/api/me/onboarding/finish` | Ends onboarding (any untouched steps count as skipped). |

Request bodies per step:
- `motivation`: `{ motivation }`
- `skills`: `{ skills: string[], customSkills: string[] }`
- `interests`: `{ interests: string[], hoursPerWeek, weeklyGoalCents | null }`
- `suggestions`: `{}`
- `appearance`: `{ theme, accent, density, reduceMotion }`
- `privacy`: `{ preset }` or `{ preset: "custom", privacy: {...} }`, plus `emailOptIn`
