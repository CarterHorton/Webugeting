import type { BudgetRules, GroupSpendingDay, GroupSubcategory, SharedSpend } from "./budget-group";
import type { ChallengeType } from "./challenge";
import type { Appearance } from "./appearance";
import type { HustleProfile, HustleSuggestion, OnboardingStep } from "./onboarding";
import type { ReportReason } from "./reports";
import type { Role } from "./roles";
import type { Category } from "./categories";
import type { CategoryTotal, WeeklySnapshot } from "./leaderboard";
import type { PrivacySettings } from "./privacy";

/** Shapes shared by the React client and the API worker. */

export interface Me {
  userId: string;
  username: string;
  displayName: string;
  bio: string;
  emailOptIn: boolean;
  hasPassword: boolean;
  hasGoogle: boolean;
  privacy: PrivacySettings;
  joinedAt: number;
  /** "user" for everyone but staff. Staff see the Admin dashboard. */
  role: Role;
  appearance: Appearance;
  onboarding: OnboardingSummary;
}

/** GET /api/me/onboarding, and what every onboarding write returns. */
export type OnboardingView = OnboardingSummary & {
  progress: { completed: OnboardingStep[]; skipped: OnboardingStep[] };
  profile: HustleProfile;
  appearance: Appearance;
  privacy: PrivacySettings;
  emailOptIn: boolean;
  suggestions: HustleSuggestion[];
};

export interface OnboardingSummary {
  /** new: just signed up. in-progress: some steps answered. done: finished or skipped. legacy: account predates onboarding. */
  status: "new" | "in-progress" | "done" | "legacy";
  nextStep: OnboardingStep | null;
}

export interface PrivateEntry {
  id: string;
  /** "income" is private "Job / other income" (shared/income.ts); missing means a hustle entry. */
  kind?: "hustle" | "income";
  amountCents: number;
  /** Missing on entries logged before expense tracking existed (treat as 0). */
  expenseCents?: number;
  categoryId: string;
  date: string;
  note: string;
  shareNote: boolean;
  groupIds: string[];
  createdAt: number;
}

export type GroupStatus = "upcoming" | "active" | "archived";

export interface GroupMember {
  userId: string;
  username: string;
  role: "owner" | "member";
  joinedAt: number;
}

export interface GroupSummary {
  id: string;
  type: ChallengeType;
  name: string;
  status: GroupStatus;
  startDate: string;
  endDate: string;
  memberCount: number;
  /** Members log expenses and the leaderboard ranks by profit. */
  trackExpenses: boolean;
  /** Budget challenges only: what counts and the budget. */
  budgetRules?: BudgetRules;
}

/** A budget challenge as its members see it (docs/BUDGET_CHALLENGE.md §5, §9). */
export interface BudgetGroupView {
  /** Every member's budget amount for the rules' period. Always visible to the group. */
  budgets: Record<string, number>;
  /** Budgets are fixed: the challenge has started (late joiners set theirs when joining). */
  budgetsLocked: boolean;
  /** What counts and subcategory settings are fixed: the group's first spending data arrived. */
  rulesLocked: boolean;
  /** The owner's subcategories. Members' personal subcategories never appear in a group. */
  subcategories: GroupSubcategory[];
}

export interface GroupDetail extends GroupSummary {
  description: string;
  ownerId: string;
  members: GroupMember[];
  customCategories: Category[];
  /** Budget challenges only. */
  budgetView?: BudgetGroupView;
  /** Only returned to the owner. */
  inviteCode?: string;
}

/** GET /api/groups/:id/spending: what a budget challenge's members see of each other's spending. */
export interface GroupSpendingData {
  /** One row per member per day with anything in it: counting totals, logged, check-in. */
  days: (Omit<GroupSpendingDay, "shared"> & { userId: string })[];
  /** Entries members chose to share, newest first. */
  feed: (SharedSpend & { userId: string; username: string })[];
}

export interface GroupEntry {
  id: string;
  userId: string;
  username: string;
  amountCents: number;
  /** Only present in groups that track expenses. */
  expenseCents?: number;
  categoryId: string;
  date: string;
  note?: string;
  createdAt: number;
}

export interface ChatMessage {
  id: string;
  userId: string;
  username: string;
  text: string;
  sentAt: number;
}

export interface GlobalStats {
  updatedAt: number | null;
  windowDays: number;
  top: CategoryTotal[];
}

export type { WeeklySnapshot, CategoryTotal, Category, PrivacySettings };

export interface ApiError {
  error: string;
  details?: string[];
}

/** Another user as seen in friends lists, requests and block lists. */
export interface PersonRef {
  userId: string;
  username: string;
  /** When the friendship, request or block started. */
  at: number;
}

export interface SocialSummary {
  friends: PersonRef[];
  /** Requests other people sent you. */
  incoming: PersonRef[];
  /** Requests you sent that are still waiting. */
  outgoing: PersonRef[];
  blocked: PersonRef[];
  /** Challenges friends have invited you to. */
  groupInvites: GroupInvite[];
}

export interface GroupInvite {
  groupId: string;
  groupName: string;
  fromUserId: string;
  fromUsername: string;
  at: number;
}

/** One row of the direct-message inbox. */
export interface Conversation {
  userId: string;
  username: string;
  lastAt: number;
  /** Messages from them since you last opened the conversation. */
  unread: number;
}

// ----- admin dashboard -----

export interface Suspension {
  at: number;
  reason: string;
  byUserId: string;
}

export interface AdminUserSummary {
  userId: string;
  username: string;
  /** Only for admins and the owner; null otherwise. */
  email: string | null;
  role: Role;
  suspended: Suspension | null;
  joinedAt: number;
  hasPassword: boolean;
  hasGoogle: boolean;
  groupCount: number;
  friendCount: number;
  /** People this user has direct-message conversations with. */
  conversations: { userId: string; username: string; lastAt: number }[];
}

export interface AuditEntry {
  at: number;
  actorId: string;
  actorUsername: string;
  action: "bootstrap-owner" | "set-role" | "suspend" | "unsuspend" | "delete-user" | "review-dms" | "remove-dm" | "close-report";
  targetId: string;
  targetUsername: string;
  /** e.g. the role change, or which conversation was opened. */
  detail?: string;
  reason?: string;
}

/** A chat message someone reported to the moderators (shared/reports.ts). Text is plain text: never render it as HTML. */
export interface ChatReport {
  id: string;
  createdAt: number;
  reason: ReportReason;
  details: string;
  reporter: { userId: string; username: string };
  reported: { userId: string; username: string };
  where: { kind: "dm" } | { kind: "group"; groupId: string; groupName: string };
  /** A copy of the message as it was when reported, so removing it later doesn't erase the evidence. */
  message: { id: string; text: string; sentAt: number };
  status: "open" | "resolved" | "dismissed";
  resolution?: { byUserId: string; byUsername: string; at: number; note: string };
}
