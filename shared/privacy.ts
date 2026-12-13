import type { CategoryTotal } from "./leaderboard";

/**
 * What a user chooses to show on their public profile (@username page).
 * Everything defaults to hidden: data stays confidential unless the user shares it
 * or sends it to a group they belong to.
 */
export interface PrivacySettings {
  showDisplayName: boolean;
  showBio: boolean;
  showTotalEarnings: boolean;
  /** Pie chart of earnings by category. */
  showCategoryBreakdown: boolean;
  /** Names of the challenge groups the user is in. */
  showGroups: boolean;
  /** Recent entry notes ("how I made it" posts), without amounts unless showTotalEarnings. */
  showRecentNotes: boolean;
  /** Skills from onboarding (see shared/onboarding.ts). */
  showSkills: boolean;
}

export const DEFAULT_PRIVACY: PrivacySettings = {
  showDisplayName: false,
  showBio: false,
  showTotalEarnings: false,
  showCategoryBreakdown: false,
  showGroups: false,
  showRecentNotes: false,
  showSkills: false,
};

export function sanitizePrivacy(input: unknown): PrivacySettings {
  const src = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const out = { ...DEFAULT_PRIVACY };
  for (const key of Object.keys(DEFAULT_PRIVACY) as (keyof PrivacySettings)[]) {
    if (typeof src[key] === "boolean") out[key] = src[key];
  }
  return out;
}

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
}

/** The single place that decides which profile fields leave the server. */
export function toPublicProfile(full: FullProfile, s: PrivacySettings): PublicProfile {
  const p: PublicProfile = { username: full.username, joinedAt: full.joinedAt };
  if (s.showDisplayName && full.displayName) p.displayName = full.displayName;
  if (s.showBio && full.bio) p.bio = full.bio;
  if (s.showTotalEarnings) p.totalCents = full.totalCents;
  if (s.showCategoryBreakdown) p.categories = full.categories;
  if (s.showGroups) p.groups = full.groups;
  if (s.showSkills && full.skills.length) p.skills = full.skills;
  if (s.showRecentNotes) {
    p.recentNotes = full.recentNotes.map((n) =>
      s.showTotalEarnings
        ? n
        : { date: n.date, categoryId: n.categoryId, note: n.note },
    );
  }
  return p;
}
