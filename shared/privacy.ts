import type { CategoryTotal } from "./leaderboard";

/**
 * Who may see each item on a user's profile (@username page). Every item is chosen per
 * audience (docs/BUDGET_CHALLENGE.md §9):
 * - `members`: people who are in a challenge with you right now
 * - `friends`: your friends (services/social-service.ts)
 * - `public`: anyone, signed in or not; it includes the other two
 * Everything defaults to nobody. Someone you blocked never sees any item, even a public one.
 */
export type Audience = "members" | "friends" | "public";
export const AUDIENCES: readonly Audience[] = ["members", "friends", "public"];
export type Audiences = Record<Audience, boolean>;

export const NOBODY: Audiences = { members: false, friends: false, public: false };
export const EVERYONE: Audiences = { members: true, friends: true, public: true };

/** The profile items (each one is shown to the audiences ticked for it). */
export const PROFILE_ITEMS = [
  "showDisplayName",
  "showBio",
  "showTotalEarnings",
  /** Chart of earnings by category. */
  "showCategoryBreakdown",
  /** Names of the challenge groups the user is in. */
  "showGroups",
  /** Recent entry notes ("how I made it" posts), without amounts unless total earnings are visible too. */
  "showRecentNotes",
  /** Skills from onboarding (see shared/onboarding.ts). */
  "showSkills",
] as const;

/**
 * Budget items (docs/BUDGET_CHALLENGE.md §9). Never part of this: what members of a budget
 * challenge always see there (your budget, % used and $ spent), which no setting hides.
 */
export const BUDGET_ITEMS = [
  /** Rank and % left in each budget challenge, from its latest published board. */
  "showBudgetStandings",
  /**
   * Spending per category. `members`: the per-category split of your counting spending inside
   * each budget challenge you're in (otherwise the group gets only the total). `friends` /
   * `public`: this month's non-essential totals on your profile.
   */
  "showSpendingTotals",
  "showNoSpendStreak",
  /** This month's savings rate (a percentage; never the income or amounts behind it). */
  "showSavingsRate",
] as const;

export type ProfileItem = (typeof PROFILE_ITEMS)[number];
export type BudgetItem = (typeof BUDGET_ITEMS)[number];
export type PrivacyItem = ProfileItem | BudgetItem;
export type PrivacySettings = Record<PrivacyItem, Audiences>;

export const PRIVACY_ITEMS: readonly PrivacyItem[] = [...PROFILE_ITEMS, ...BUDGET_ITEMS];

/**
 * Nobody sees anything, except that budget challenges see your counting spending per category
 * (§9 "visible to the group by default"); you can turn that off.
 */
export const DEFAULT_PRIVACY: PrivacySettings = {
  ...(Object.fromEntries(PRIVACY_ITEMS.map((k) => [k, NOBODY])) as PrivacySettings),
  showSpendingTotals: { members: true, friends: false, public: false },
};

/**
 * Untrusted or stored settings to the current shape. Settings saved before audiences existed
 * were one public-profile switch per item: `true` reads as everyone, `false` as nobody.
 */
export function sanitizePrivacy(input: unknown): PrivacySettings {
  const src = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const out = { ...DEFAULT_PRIVACY };
  for (const key of PRIVACY_ITEMS) out[key] = sanitizeAudiences(src[key], DEFAULT_PRIVACY[key]);
  return out;
}

function sanitizeAudiences(raw: unknown, fallback: Audiences): Audiences {
  if (typeof raw === "boolean") return raw ? EVERYONE : NOBODY;
  if (!raw || typeof raw !== "object") return fallback;
  const r = raw as Record<string, unknown>;
  if (r.public === true) return EVERYONE;
  return { members: r.members === true, friends: r.friends === true, public: false };
}

/** How the person looking at a profile relates to its owner. Everyone else (and the owner) is a stranger. */
export interface Viewer {
  /** The owner blocked them. */
  blocked: boolean;
  friend: boolean;
  /** In a challenge with the owner right now. */
  member: boolean;
}

export const STRANGER: Viewer = { blocked: false, friend: false, member: false };

export function canSee(audiences: Audiences, viewer: Viewer): boolean {
  if (viewer.blocked) return false;
  return audiences.public || (viewer.friend && audiences.friends) || (viewer.member && audiences.members);
}

/** One of the user's budget challenges as their profile shows it: their row on its latest published board. */
export interface BudgetStanding {
  groupId: string;
  name: string;
  rank: number;
  memberCount: number;
  /** % left over the whole challenge so far (can be negative). */
  pctLeft: number;
  /** Last day the board covers. */
  weekEnd: string;
  /** The challenge has ended: these are its final results. */
  final: boolean;
}

/** Everything a profile could show. The budget parts are optional: callers fill what they have. */
export interface FullProfile {
  username: string;
  displayName: string;
  bio: string;
  totalCents: number;
  categories: CategoryTotal[];
  groups: { id: string; name: string }[];
  recentNotes: { date: string; categoryId: string; note: string; amountCents: number }[];
  /** Skill labels (catalog and custom). */
  skills: string[];
  joinedAt: number;
  standings?: BudgetStanding[];
  /** This month's non-essential spending per base category (never essentials, income or personal subcategories). */
  spendingTotals?: CategoryTotal[];
  noSpendStreak?: number;
  /** This month's (income - spent) / income; null without income. */
  savingsRate?: number | null;
}

export interface PublicProfile {
  username: string;
  joinedAt: number;
  displayName?: string;
  bio?: string;
  totalCents?: number;
  categories?: CategoryTotal[];
  groups?: { id: string; name: string }[];
  recentNotes?: { date: string; categoryId: string; note: string; amountCents?: number }[];
  skills?: string[];
  standings?: BudgetStanding[];
  spendingTotals?: CategoryTotal[];
  noSpendStreak?: number;
  savingsRate?: number;
}

/** The single place that decides which profile fields leave the server, for one viewer. */
export function toPublicProfile(full: FullProfile, s: PrivacySettings, viewer: Viewer = STRANGER): PublicProfile {
  const p: PublicProfile = { username: full.username, joinedAt: full.joinedAt };
  const sees = (item: PrivacyItem) => canSee(s[item], viewer);
  if (sees("showDisplayName") && full.displayName) p.displayName = full.displayName;
  if (sees("showBio") && full.bio) p.bio = full.bio;
  if (sees("showTotalEarnings")) p.totalCents = full.totalCents;
  if (sees("showCategoryBreakdown")) p.categories = full.categories;
  if (sees("showGroups")) p.groups = full.groups;
  if (sees("showSkills") && full.skills.length) p.skills = full.skills;
  if (sees("showBudgetStandings") && full.standings) p.standings = full.standings;
  // Its group-members audience is the split inside budget challenges (services/budget-sync.ts), not the profile.
  if (canSee({ ...s.showSpendingTotals, members: false }, viewer) && full.spendingTotals) p.spendingTotals = full.spendingTotals;
  if (sees("showNoSpendStreak") && full.noSpendStreak !== undefined) p.noSpendStreak = full.noSpendStreak;
  if (sees("showSavingsRate") && typeof full.savingsRate === "number") p.savingsRate = full.savingsRate;
  if (sees("showRecentNotes")) {
    p.recentNotes = full.recentNotes.map((n) =>
      sees("showTotalEarnings") ? n : { date: n.date, categoryId: n.categoryId, note: n.note },
    );
  }
  return p;
}
