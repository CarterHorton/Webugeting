import type { ChallengeType } from "../../../shared/challenge";
import { validateDisplayName } from "../../../shared/impersonation";
import { DEFAULT_APPEARANCE, validateAppearance, type Appearance } from "../../../shared/appearance";
import {
  EMPTY_HUSTLE_PROFILE,
  ONBOARDING_STEPS,
  SKILLS,
  nextStep,
  suggestHustles,
  validateInterestsStep,
  validateMotivationStep,
  validatePrivacyStep,
  validateSkillsStep,
  withProfileItems,
  type HustleProfile,
  type OnboardingStep,
} from "../../../shared/onboarding";
import type { Role } from "../../../shared/roles";
import { sumByCategory, topCategories } from "../../../shared/leaderboard";
import { DEFAULT_PRIVACY, sanitizePrivacy, STRANGER, toPublicProfile, type BudgetStanding, type FullProfile, type PrivacySettings, type PublicProfile, type Viewer } from "../../../shared/privacy";
import { monthlyOverview, monthRange } from "../../../shared/overview";
import { noSpendStreak } from "../../../shared/spending";
import { NON_ESSENTIAL_IDS } from "../../../shared/spending-categories";
import { hustleEntries, isIncomeEntry } from "../../../shared/income";
import { addDays, isEntryDateLocked, isWithinPersonalHistory, toIsoDate } from "../../../shared/time";
import type { AdminUserSummary, Me, OnboardingSummary, OnboardingView, PrivateEntry, Suspension } from "../../../shared/types";
import { BIO_MAX } from "../../../shared/validation";
import { AppError, badRequest, conflict, notFound } from "../errors";
import type { EncryptedStore } from "../storage/encrypted-store";
import { isClientLocked, recordAttempt, type LoginBook } from "./lockout";
import { PasswordResetService } from "./password-reset";
import { InboxService } from "./direct-chat-service";
import { SocialService } from "./social-service";
import { SpendingService, TOO_OLD } from "./spending-service";

export interface UserRecord {
  userId: string;
  username: string;
  email: string;
  displayName: string;
  bio: string;
  emailOptIn: boolean;
  /** PBKDF2 hash computed in the Worker; null for Google-only accounts. */
  passwordHash: string | null;
  googleLinked: boolean;
  /** Bumped by a password reset to sign out every existing session. Missing means 0. */
  sessionVersion?: number;
  /** Blind index of the linked Google account, kept so deleting the account can release it. */
  googleIndex?: string;
  /** Staff role; missing means "user". */
  role?: Role;
  /** Set by a moderator; blocks sign-in and ends sessions until lifted. */
  suspended?: Suspension;
  /** How the site looks for this user; missing means DEFAULT_APPEARANCE. */
  appearance?: Appearance;
  /** Missing on accounts created before onboarding existed ("legacy"). */
  onboarding?: OnboardingState;
  privacy: PrivacySettings;
  joinedAt: number;
}

export interface NewUser {
  userId: string;
  username: string;
  email: string;
  passwordHash: string | null;
  googleLinked: boolean;
  googleIndex?: string;
  emailOptIn: boolean;
  now: number;
}

export interface ProfilePatch {
  displayName?: unknown;
  bio?: unknown;
  emailOptIn?: unknown;
  privacy?: unknown;
}

export type PasswordResetRequest =
  | { kind: "link"; email: string; username: string; token: string }
  | { kind: "google-only"; email: string; username: string }
  | { kind: "throttled" };

/** Someone looking at a profile: who they are and the challenges they are in (read from their own object). */
export interface ProfileViewer {
  userId: string;
  groupIds: readonly string[];
}

export interface GroupRef {
  id: string;
  name: string;
  /** Missing on groups joined before types existed, which are all hustle challenges. */
  type?: ChallengeType;
}

/** One instance per user. Holds the user's private, encrypted copy of everything they log. */
export class UserService {
  /** Friends, requests and blocks share the user's encrypted store. */
  readonly social: SocialService;
  /** Direct-message inbox (the messages themselves live in DirectChatDO). */
  readonly inbox: InboxService;
  /** Spending ledger, check-ins, personal subcategories and recurring rules (personal budgeting). */
  readonly spending: SpendingService;
  private readonly resets: PasswordResetService;

  constructor(private readonly store: EncryptedStore) {
    this.social = new SocialService(store, () => this.isActive());
    this.inbox = new InboxService(store, () => this.isActive());
    this.spending = new SpendingService(store, () => this.isActive());
    this.resets = new PasswordResetService(store);
  }

  private async record(): Promise<UserRecord> {
    const r = await this.store.get<UserRecord>("profile");
    if (!r) throw notFound("User not found");
    return r;
  }

  async create(u: NewUser): Promise<void> {
    if (await this.store.get("profile")) throw conflict("User already exists");
    const rec: UserRecord = {
      userId: u.userId,
      username: u.username,
      email: u.email,
      displayName: "",
      bio: "",
      emailOptIn: u.emailOptIn,
      passwordHash: u.passwordHash,
      googleLinked: u.googleLinked,
      ...(u.googleIndex ? { googleIndex: u.googleIndex } : {}),
      privacy: DEFAULT_PRIVACY,
      joinedAt: u.now,
      onboarding: { completed: [], skipped: [], completedAt: null },
    };
    await this.store.put("profile", rec);
  }

  async getMe(): Promise<Me> {
    const r = await this.record();
    return {
      userId: r.userId,
      username: r.username,
      displayName: r.displayName,
      bio: r.bio,
      emailOptIn: r.emailOptIn,
      hasPassword: r.passwordHash !== null,
      hasGoogle: r.googleLinked,
      privacy: sanitizePrivacy(r.privacy),
      joinedAt: r.joinedAt,
      role: r.role ?? "user",
      appearance: r.appearance ?? DEFAULT_APPEARANCE,
      onboarding: onboardingSummary(r.onboarding),
    };
  }

  // ----- onboarding (rules in shared/onboarding.ts, design in docs/ONBOARDING.md) -----

  private async hustleProfile(): Promise<HustleProfile> {
    return { ...EMPTY_HUSTLE_PROFILE, ...((await this.store.get<Partial<HustleProfile>>("hustle")) ?? {}) };
  }

  async onboardingView(): Promise<OnboardingView> {
    const r = await this.record();
    const profile = await this.hustleProfile();
    const state = r.onboarding ?? { completed: [], skipped: [], completedAt: null };
    return {
      ...onboardingSummary(r.onboarding),
      progress: { completed: state.completed, skipped: state.skipped },
      profile,
      appearance: r.appearance ?? DEFAULT_APPEARANCE,
      privacy: sanitizePrivacy(r.privacy),
      emailOptIn: r.emailOptIn,
      suggestions: suggestHustles(profile),
    };
  }

  /** Validates and saves one step's answers and marks the step done. Also used after onboarding. */
  async saveOnboardingStep(step: OnboardingStep, body: unknown): Promise<OnboardingView> {
    const r = await this.record();
    const ok = <T>(res: { ok: true; value: T } | { ok: false; error: string }): T => {
      if (!res.ok) throw badRequest(res.error);
      return res.value;
    };
    if (step === "motivation" || step === "skills" || step === "interests") {
      const patch =
        step === "motivation" ? ok(validateMotivationStep(body)) : step === "skills" ? ok(validateSkillsStep(body)) : ok(validateInterestsStep(body));
      await this.store.put("hustle", { ...(await this.hustleProfile()), ...patch });
    } else if (step === "appearance") {
      r.appearance = ok(validateAppearance(body));
    } else if (step === "privacy") {
      const v = ok(validatePrivacyStep(body));
      r.privacy = withProfileItems(sanitizePrivacy(r.privacy), v.privacy);
      r.emailOptIn = v.emailOptIn;
    }
    const state = r.onboarding ?? { completed: [], skipped: [], completedAt: null };
    r.onboarding = {
      ...state,
      completed: state.completed.includes(step) ? state.completed : [...state.completed, step],
      skipped: state.skipped.filter((s) => s !== step),
    };
    await this.store.put("profile", r);
    return this.onboardingView();
  }

  async skipOnboardingStep(step: OnboardingStep): Promise<OnboardingView> {
    const r = await this.record();
    const state = r.onboarding ?? { completed: [], skipped: [], completedAt: null };
    if (!state.completed.includes(step) && !state.skipped.includes(step)) {
      r.onboarding = { ...state, skipped: [...state.skipped, step] };
      await this.store.put("profile", r);
    }
    return this.onboardingView();
  }

  /** Ends onboarding; steps never answered count as skipped. */
  async finishOnboarding(now: number): Promise<OnboardingView> {
    const r = await this.record();
    const state = r.onboarding ?? { completed: [], skipped: [], completedAt: null };
    const untouched = ONBOARDING_STEPS.filter((s) => !state.completed.includes(s) && !state.skipped.includes(s));
    r.onboarding = { ...state, skipped: [...state.skipped, ...untouched], completedAt: state.completedAt ?? now };
    await this.store.put("profile", r);
    return this.onboardingView();
  }

  async updateProfile(patch: ProfilePatch): Promise<Me> {
    const r = await this.record();
    if (patch.displayName !== undefined) {
      const v = validateDisplayName(patch.displayName);
      if (!v.ok) throw badRequest(v.error);
      r.displayName = v.value;
    }
    if (patch.bio !== undefined) {
      if (typeof patch.bio !== "string") throw badRequest("Invalid bio");
      const v = patch.bio.trim();
      if (v.length > BIO_MAX) throw badRequest(`Bio is limited to ${BIO_MAX} characters`);
      r.bio = v;
    }
    if (patch.emailOptIn !== undefined) r.emailOptIn = patch.emailOptIn === true;
    if (patch.privacy !== undefined) r.privacy = sanitizePrivacy({ ...r.privacy, ...(patch.privacy as object) });
    await this.store.put("profile", r);
    return this.getMe();
  }

  // ----- authentication support -----

  /**
   * Returns the stored hash for the Worker to verify, or null when no password can be used:
   * the account has none (Google-only), or `client` is locked out of it. A locked client is
   * answered exactly like a wrong password, so the lock never reveals that the account exists.
   */
  async getPasswordHash(now: number, client: string): Promise<string | null> {
    const r = await this.record();
    if (isClientLocked(await this.loginBook(), client, now)) return null;
    return r.passwordHash;
  }

  async recordLoginResult(success: boolean, now: number, client: string): Promise<void> {
    await this.store.put("logins", recordAttempt(await this.loginBook(), client, success, now));
    // The old account-wide lock (one shared counter) is no longer used.
    await this.store.delete("login");
  }

  private async loginBook(): Promise<LoginBook> {
    return (await this.store.get<LoginBook>("logins")) ?? {};
  }

  // ----- password reset -----

  /**
   * Decides what the "forgot password" email should be. Google-only accounts are told to
   * use Google instead of getting a link. "throttled" means send nothing.
   */
  async requestPasswordReset(now: number): Promise<PasswordResetRequest> {
    const r = await this.record();
    if (!(await this.resets.takeEmailSlot(now))) return { kind: "throttled" };
    if (r.passwordHash === null) return { kind: "google-only", email: r.email, username: r.username };
    return { kind: "link", email: r.email, username: r.username, token: await this.resets.issue(now) };
  }

  /** Checks a reset link before showing the form. Returns the username for the password rules. */
  async checkPasswordReset(token: unknown, now: number): Promise<{ username: string; email: string }> {
    // Token first: an unknown account has no token, so it fails exactly like a bad link.
    await this.resets.verify(token, now);
    const r = await this.record();
    return { username: r.username, email: r.email };
  }

  /**
   * Uses up the link, sets the new password (already hashed by the Worker), clears any login
   * lock, and signs out every existing session. Returns the new session version.
   */
  async completePasswordReset(token: unknown, passwordHash: string, now: number): Promise<number> {
    await this.resets.consume(token, now);
    const r = await this.record();
    r.passwordHash = passwordHash;
    await this.store.put("profile", r);
    await this.store.delete("logins");
    await this.store.delete("login");
    return this.revokeSessions();
  }

  // ----- sessions -----

  /** Ends every existing session (every cookie issued so far). Returns the new version. */
  async revokeSessions(): Promise<number> {
    const r = await this.record();
    r.sessionVersion = (r.sessionVersion ?? 0) + 1;
    await this.store.put("profile", r);
    return r.sessionVersion;
  }

  /** Stamped into new session cookies. Refuses while the account is suspended. */
  async sessionVersion(): Promise<number> {
    const r = await this.record();
    if (r.suspended) throw new AppError(403, "This account has been suspended. Contact support if you think this is a mistake.");
    return r.sessionVersion ?? 0;
  }

  /** A session is valid while the account exists, isn't suspended, and nothing has revoked its version. */
  async isSessionValid(version: number): Promise<boolean> {
    const r = await this.store.get<UserRecord>("profile");
    return r !== undefined && !r.suspended && (r.sessionVersion ?? 0) === version;
  }

  // ----- staff -----

  async role(): Promise<Role> {
    return (await this.record()).role ?? "user";
  }

  async setRole(role: Role): Promise<void> {
    const r = await this.record();
    if (role === "user") delete r.role;
    else r.role = role;
    await this.store.put("profile", r);
  }

  async suspend(reason: string, byUserId: string, now: number): Promise<void> {
    const r = await this.record();
    r.suspended = { at: now, reason, byUserId };
    r.sessionVersion = (r.sessionVersion ?? 0) + 1;
    await this.store.put("profile", r);
  }

  async unsuspend(): Promise<void> {
    const r = await this.record();
    delete r.suspended;
    await this.store.put("profile", r);
  }

  /** What the admin dashboard shows about this account. */
  async adminSummary(includeEmail: boolean): Promise<AdminUserSummary> {
    const r = await this.record();
    const social = await this.social.summary();
    return {
      userId: r.userId,
      username: r.username,
      email: includeEmail ? r.email : null,
      role: r.role ?? "user",
      suspended: r.suspended ?? null,
      joinedAt: r.joinedAt,
      hasPassword: r.passwordHash !== null,
      hasGoogle: r.googleLinked,
      groupCount: (await this.listGroups()).length,
      friendCount: social.friends.length,
      conversations: (await this.inbox.list()).map((c) => ({ userId: c.userId, username: c.username, lastAt: c.lastAt })),
    };
  }

  /** Groups and conversations where this user may have live connections to close when signed out. */
  async liveConnectionTargets(): Promise<{ groupIds: string[]; peerIds: string[] }> {
    return {
      groupIds: (await this.listGroups()).map((g) => g.id),
      peerIds: (await this.inbox.list()).map((c) => c.userId),
    };
  }

  /** False once the account is deleted (or never existed): its sessions stop working. */
  async isActive(): Promise<boolean> {
    return (await this.store.get("profile")) !== undefined;
  }

  async setGoogleLinked(googleIndex: string): Promise<void> {
    const r = await this.record();
    r.googleLinked = true;
    r.googleIndex = googleIndex;
    await this.store.put("profile", r);
  }

  async getUsername(): Promise<string> {
    return (await this.record()).username;
  }

  /** Where to send staff alerts (new reports). Staff get these whatever their newsletter choice. */
  async staffAlertContact(): Promise<{ email: string; username: string; role: Role }> {
    const r = await this.record();
    return { email: r.email, username: r.username, role: r.role ?? "user" };
  }

  /** Email for notifications, only if the user opted in. */
  async getNotificationEmail(): Promise<{ email: string; username: string } | null> {
    const r = await this.record();
    return r.emailOptIn ? { email: r.email, username: r.username } : null;
  }

  // ----- entries -----

  async addEntry(entry: PrivateEntry): Promise<PrivateEntry> {
    await this.record();
    await this.store.put(`entry:${entry.id}`, entry);
    return entry;
  }

  async listEntries(): Promise<PrivateEntry[]> {
    const rows = await this.store.list<PrivateEntry>({ prefix: "entry:" });
    return rows.map(([, e]) => e).sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt);
  }

  async deleteEntry(id: string, now: number): Promise<PrivateEntry> {
    const e = await this.store.get<PrivateEntry>(`entry:${id}`);
    if (!e) throw notFound("Entry not found");
    // Private income never reaches a challenge, so only the 90-day window applies to it.
    if (isIncomeEntry(e)) {
      if (!isWithinPersonalHistory(e.date, now)) throw badRequest(TOO_OLD);
    } else if (isEntryDateLocked(e.date, now)) {
      throw badRequest("That week's leaderboard has already been published; its entries are locked");
    }
    await this.store.delete(`entry:${id}`);
    return e;
  }

  // ----- groups -----

  async listGroups(): Promise<GroupRef[]> {
    return (await this.store.get<GroupRef[]>("groups")) ?? [];
  }

  async addGroup(g: GroupRef): Promise<void> {
    const groups = await this.listGroups();
    if (!groups.some((x) => x.id === g.id)) groups.push(g);
    await this.store.put("groups", groups);
  }

  /** Leaving keeps their entries and messages in the group, so remember it for account deletion. */
  async removeGroup(id: string): Promise<void> {
    await this.store.put("groups", (await this.listGroups()).filter((g) => g.id !== id));
    const past = (await this.store.get<string[]>("pastGroups")) ?? [];
    if (!past.includes(id)) await this.store.put("pastGroups", [...past, id]);
  }

  // ----- account deletion -----

  /** Everything needed to purge this account from the rest of the app, read before it is wiped. */
  async collectForDeletion(): Promise<{
    username: string;
    email: string;
    googleIndex: string | null;
    entries: PrivateEntry[];
    groupIds: string[];
    connectedUserIds: string[];
    conversationPeerIds: string[];
  }> {
    const r = await this.record();
    const past = (await this.store.get<string[]>("pastGroups")) ?? [];
    return {
      username: r.username,
      email: r.email,
      googleIndex: r.googleIndex ?? null,
      entries: await this.listEntries(),
      groupIds: [...new Set([...(await this.listGroups()).map((g) => g.id), ...past])],
      connectedUserIds: await this.social.connectedUserIds(),
      conversationPeerIds: (await this.inbox.list()).map((c) => c.userId),
    };
  }

  /** Removes a deleted user from this account's friends, blocks, invites and inbox. */
  async forgetUser(userId: string): Promise<void> {
    if (!(await this.isActive())) return;
    await this.social.forget(userId);
    await this.inbox.forget(userId);
  }

  // ----- public profile -----

  /** How `viewer` relates to this user. Only this user's own object decides friends and blocks. The owner sees the public view. */
  private async viewerRelation(viewer: ProfileViewer | undefined, r: UserRecord): Promise<Viewer> {
    if (!viewer || viewer.userId === r.userId) return STRANGER;
    const theirs = new Set(viewer.groupIds);
    return {
      blocked: await this.social.isBlocking(viewer.userId),
      friend: await this.social.isFriend(viewer.userId),
      member: (await this.listGroups()).some((g) => theirs.has(g.id)),
    };
  }

  /**
   * The profile as `viewer` may see it (signed out when missing). `standings` are the user's
   * rows on their budget challenges' latest boards, which the Worker reads from the groups.
   * Budget items cover the UTC month and day of `now`.
   */
  async getPublicProfile(viewer?: ProfileViewer, now: number = Date.now(), standings: BudgetStanding[] = []): Promise<PublicProfile> {
    const r = await this.record();
    const settings = sanitizePrivacy(r.privacy);
    const relation = await this.viewerRelation(viewer, r);
    const allEntries = await this.listEntries();
    // Private "Job / other income" never appears on a profile.
    const entries = hustleEntries(allEntries);
    const hustle = await this.hustleProfile();
    const full: FullProfile = {
      username: r.username,
      displayName: r.displayName,
      bio: r.bio,
      joinedAt: r.joinedAt,
      totalCents: entries.reduce((s, e) => s + e.amountCents, 0),
      categories: topCategories(sumByCategory(entries), 50),
      groups: await this.listGroups(),
      recentNotes: entries
        .filter((e) => e.note && e.shareNote)
        .slice(0, 10)
        .map((e) => ({ date: e.date, categoryId: e.categoryId, note: e.note, amountCents: e.amountCents })),
      skills: [...hustle.skills.map(skillLabel), ...hustle.customSkills],
      standings,
      ...(await this.budgetProfileItems(allEntries, now)),
    };
    return toPublicProfile(full, settings, relation);
  }

  /**
   * This month's spending totals (non-essential base categories only), the no-spend streak and
   * the savings rate. Only toPublicProfile decides who sees them.
   */
  private async budgetProfileItems(earnings: readonly PrivateEntry[], now: number): Promise<Pick<FullProfile, "spendingTotals" | "noSpendStreak" | "savingsRate">> {
    const today = toIsoDate(now);
    const month = monthRange(today);
    const ledger = await this.spending.ledger({ startDate: addDays(today, -STREAK_LOOKBACK_DAYS), endDate: addDays(today, 1) });
    const inMonth = ledger.entries.filter((e) => e.date >= month.startDate && e.date < month.endDate);
    const nonEssential = new Set<string>(NON_ESSENTIAL_IDS);
    return {
      spendingTotals: topCategories(sumByCategory(inMonth.filter((e) => nonEssential.has(e.categoryId))), 50),
      noSpendStreak: noSpendStreak(ledger, today),
      savingsRate: monthlyOverview({ spending: inMonth, earnings, essentials: {}, month }).savingsRate,
    };
  }
}

/** How far back a no-spend streak is counted. */
const STREAK_LOOKBACK_DAYS = 366;

export interface OnboardingState {
  completed: OnboardingStep[];
  skipped: OnboardingStep[];
  completedAt: number | null;
}


/** "legacy": the account predates onboarding, so the app offers it rather than starting it. */
function onboardingSummary(state: OnboardingState | undefined): OnboardingSummary {
  if (!state) return { status: "legacy", nextStep: "motivation" };
  const next = nextStep(state);
  if (state.completedAt !== null) return { status: "done", nextStep: null };
  if (next === null) return { status: "done", nextStep: null };
  return { status: state.completed.length + state.skipped.length === 0 ? "new" : "in-progress", nextStep: next };
}

function skillLabel(id: string): string {
  return SKILLS.find((s) => s.id === id)?.label ?? id;
}
