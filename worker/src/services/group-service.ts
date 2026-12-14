import type { BudgetMember, BudgetSnapshot } from "../../../shared/budget";
import type { BudgetStanding } from "../../../shared/privacy";
import type { BudgetPushTarget, BudgetRules, NewBudgetRules } from "../../../shared/budget-group";
import { validateCustomCategory, type Category } from "../../../shared/categories";
import { challengeTypeOf, type ChallengeType } from "../../../shared/challenge";
import { buildWeeklySnapshot, metricFor, removeFromSnapshot, type LedgerEntry, type WeeklySnapshot } from "../../../shared/leaderboard";
import { addDays, isEntryDateLocked, latestPublishableWeek, toIsoDate, weekIdForDate } from "../../../shared/time";
import type { ChatMessage, GroupDetail, GroupEntry, GroupMember, GroupSpendingData, GroupStatus, GroupSummary } from "../../../shared/types";
import { GROUP_MAX_MEMBERS, slidingWindow, validateChatText, validateEntryInput } from "../../../shared/validation";
import { AppError, badRequest, conflict, forbidden, notFound } from "../errors";
import type { EncryptedStore } from "../storage/encrypted-store";
import { BudgetGroupService } from "./budget-group-service";

export interface GroupMeta {
  id: string;
  /** Missing on groups created before types existed (= "hustle"); read it with `challengeTypeOf`. */
  type?: ChallengeType;
  name: string;
  description: string;
  ownerId: string;
  startDate: string;
  /** Exclusive. */
  endDate: string;
  createdAt: number;
  inviteCode: string;
  archivedAt: number | null;
  lastPublishedWeek: string | null;
  /** Missing on groups created before the setting existed (= false). */
  trackExpenses?: boolean;
  /** Budget challenges only (services/budget-group-service.ts). */
  budget?: BudgetRules;
  /** Budget challenges: when the first spending data arrived, which locks what counts. */
  budgetDataAt?: number;
}

export interface NewGroup {
  id: string;
  type: ChallengeType;
  name: string;
  description: string;
  startDate: string;
  endDate: string;
  inviteCode: string;
  owner: { userId: string; username: string };
  trackExpenses?: boolean;
  /** Required for budget challenges. */
  budget?: NewBudgetRules;
  now: number;
}

interface StoredGroupEntry extends GroupEntry {
  shareNote: boolean;
}

export interface UserRef {
  userId: string;
  username: string;
}

export interface TickResult {
  name: string;
  /** Newest snapshot published during this tick, if any (used for the weekly email). */
  published: WeeklySnapshot | null;
  /** The same for budget challenges (`published` is then null). */
  budgetPublished: BudgetSnapshot | null;
  memberIds: string[];
  /** True once the group is archived and its final week is published: the cron can stop visiting it. */
  done: boolean;
}

export const CHAT_RATE_LIMIT = 10;
export const CHAT_RATE_WINDOW_MS = 10_000;

export function groupStatus(meta: Pick<GroupMeta, "startDate" | "endDate" | "archivedAt">, now: number): GroupStatus {
  const today = toIsoDate(now);
  if (meta.archivedAt !== null || today >= meta.endDate) return "archived";
  if (today < meta.startDate) return "upcoming";
  return "active";
}

/** One instance per challenge group: membership, shared entries, weekly snapshots, chat. */
export class GroupService {
  /** Per-user chat send history; in memory is fine because it only throttles bursts. */
  private chatHistory = new Map<string, number[]>();
  /** Budget-challenge rules, budgets, subcategories and spending (same store). */
  readonly budget: BudgetGroupService;

  constructor(private readonly store: EncryptedStore) {
    this.budget = new BudgetGroupService(store);
  }

  private async meta(): Promise<GroupMeta> {
    const m = await this.store.get<GroupMeta>("meta");
    if (!m) throw notFound("Group not found");
    return m;
  }

  private async members(): Promise<GroupMember[]> {
    return (await this.store.get<GroupMember[]>("members")) ?? [];
  }

  private async requireMember(userId: string): Promise<{ meta: GroupMeta; members: GroupMember[]; me: GroupMember }> {
    const [meta, members] = await Promise.all([this.meta(), this.members()]);
    const me = members.find((m) => m.userId === userId);
    // 404 rather than 403 so non-members cannot probe which group ids exist.
    if (!me) throw notFound("Group not found");
    return { meta, members, me };
  }

  async create(g: NewGroup): Promise<GroupSummary> {
    if (await this.store.get("meta")) throw conflict("Group already exists");
    const meta: GroupMeta = {
      id: g.id,
      type: g.type,
      name: g.name,
      description: g.description,
      ownerId: g.owner.userId,
      startDate: g.startDate,
      endDate: g.endDate,
      createdAt: g.now,
      inviteCode: g.inviteCode,
      archivedAt: null,
      lastPublishedWeek: null,
      trackExpenses: g.trackExpenses === true,
    };
    if (g.type === "budget") {
      if (!g.budget) throw badRequest("Choose what counts and the budget");
      meta.trackExpenses = false;
      meta.budget = g.budget.rules;
      await this.budget.init(g.owner.userId, g.budget);
    }
    await this.store.put("meta", meta);
    await this.store.put("members", [{ userId: g.owner.userId, username: g.owner.username, role: "owner", joinedAt: g.now }]);
    await this.store.put("categories", []);
    return this.summary(g.now);
  }

  async summary(now: number): Promise<GroupSummary> {
    const [meta, members] = await Promise.all([this.meta(), this.members()]);
    return {
      id: meta.id,
      type: challengeTypeOf(meta),
      name: meta.name,
      status: groupStatus(meta, now),
      startDate: meta.startDate,
      endDate: meta.endDate,
      memberCount: members.length,
      trackExpenses: meta.trackExpenses === true,
      ...(meta.budget ? { budgetRules: meta.budget } : {}),
    };
  }

  async detail(userId: string, now: number): Promise<GroupDetail> {
    const { meta, members } = await this.requireMember(userId);
    const detail: GroupDetail = {
      ...(await this.summary(now)),
      description: meta.description,
      ownerId: meta.ownerId,
      members,
      customCategories: (await this.store.get<Category[]>("categories")) ?? [],
    };
    const budgetView = await this.budget.view(meta, members, now);
    if (budgetView) detail.budgetView = budgetView;
    if (meta.ownerId === userId) detail.inviteCode = meta.inviteCode;
    return detail;
  }

  /** What someone holding an invite link may see before joining. */
  async invitePreview(code: string, now: number): Promise<GroupSummary & { description: string }> {
    const meta = await this.meta();
    if (meta.inviteCode !== code) throw notFound("Invite link is invalid or has been replaced");
    return this.preview(now);
  }

  /** The same, for someone a friend invited (the caller checked the invite). */
  async preview(now: number): Promise<GroupSummary & { description: string }> {
    return { ...(await this.summary(now)), description: (await this.meta()).description };
  }

  /** `budgetCents`: the joiner's own budget, required by budget challenges with personal budgets. */
  async join(user: UserRef, code: string, now: number, budgetCents?: unknown): Promise<GroupSummary> {
    const [meta, members] = await Promise.all([this.meta(), this.members()]);
    if (meta.inviteCode !== code) throw notFound("Invite link is invalid or has been replaced");
    if (groupStatus(meta, now) === "archived") throw badRequest("This challenge has ended");
    if (members.some((m) => m.userId === user.userId)) return this.summary(now);
    if (members.length >= GROUP_MAX_MEMBERS) throw badRequest(`Groups are limited to ${GROUP_MAX_MEMBERS} members`);
    await this.addMember(meta, members, user, now, budgetCents);
    return this.summary(now);
  }

  private async addMember(meta: GroupMeta, members: GroupMember[], user: UserRef, now: number, budgetCents: unknown): Promise<void> {
    const budget = this.budget.checkJoinBudget(meta, budgetCents);
    members.push({ userId: user.userId, username: user.username, role: "member", joinedAt: now });
    await this.store.put("members", members);
    await this.budget.saveJoinBudget(user.userId, budget);
  }

  /**
   * May `inviterId` invite `targetId`? Checked before the invite is delivered.
   * Returns what the invitee will see.
   */
  async checkFriendInvite(inviterId: string, targetId: string, now: number): Promise<{ groupId: string; groupName: string }> {
    const { meta, members } = await this.requireMember(inviterId);
    if (groupStatus(meta, now) === "archived") throw badRequest("This challenge has ended");
    if (members.some((m) => m.userId === targetId)) throw conflict("They're already in this challenge");
    if (members.length >= GROUP_MAX_MEMBERS) throw badRequest(`Groups are limited to ${GROUP_MAX_MEMBERS} members`);
    return { groupId: meta.id, groupName: meta.name };
  }

  /** Joins through a friend's invite instead of the link. The inviter must still be a member. */
  async joinByFriendInvite(user: UserRef, inviterId: string, now: number, budgetCents?: unknown): Promise<GroupSummary> {
    const [meta, members] = await Promise.all([this.meta(), this.members()]);
    if (members.some((m) => m.userId === user.userId)) return this.summary(now);
    if (!members.some((m) => m.userId === inviterId)) throw badRequest("The friend who invited you has left this challenge");
    if (groupStatus(meta, now) === "archived") throw badRequest("This challenge has ended");
    if (members.length >= GROUP_MAX_MEMBERS) throw badRequest(`Groups are limited to ${GROUP_MAX_MEMBERS} members`);
    await this.addMember(meta, members, user, now, budgetCents);
    return this.summary(now);
  }

  async leave(userId: string): Promise<void> {
    const { meta, members } = await this.requireMember(userId);
    if (meta.ownerId === userId && members.length > 1) {
      throw badRequest("The group owner cannot leave while other members remain");
    }
    await this.store.put("members", members.filter((m) => m.userId !== userId));
  }

  /** Owner-only. Returns the old code so the caller can remove it from the registry. */
  async rotateInvite(userId: string, newCode: string): Promise<{ oldCode: string; newCode: string }> {
    const { meta } = await this.requireMember(userId);
    if (meta.ownerId !== userId) throw forbidden("Only the group owner can reset the invite link");
    const oldCode = meta.inviteCode;
    meta.inviteCode = newCode;
    await this.store.put("meta", meta);
    return { oldCode, newCode };
  }

  /**
   * Owner-only. Switching between "earned" and "profit" ranking is allowed only until
   * the first entry is logged, so the scoring can't change in the middle of a competition.
   */
  async setTrackExpenses(userId: string, trackExpenses: boolean, now: number): Promise<GroupSummary> {
    const { meta } = await this.requireMember(userId);
    if (meta.ownerId !== userId) throw forbidden("Only the group owner can change how the group is scored");
    if (groupStatus(meta, now) === "archived") throw badRequest("This challenge has ended");
    if ((await this.store.list({ prefix: "entry:", limit: 1 })).length > 0) {
      throw badRequest("Expense tracking can only be changed before anyone logs an entry");
    }
    meta.trackExpenses = trackExpenses;
    await this.store.put("meta", meta);
    return this.summary(now);
  }

  // ----- budget challenges (services/budget-group-service.ts) -----

  /** Owner-only: what counts (until the first spending data), the shared amount and period (until the start). */
  async updateBudgetRules(userId: string, raw: unknown, now: number): Promise<GroupSummary> {
    const { meta } = await this.requireMember(userId);
    if (meta.ownerId !== userId) throw forbidden("Only the group owner can change the rules");
    if (groupStatus(meta, now) === "archived") throw badRequest("This challenge has ended");
    await this.store.put("meta", this.budget.updateRules(meta, raw, now));
    return this.summary(now);
  }

  /** Owner-only. A subcategory under a base category; see shared/budget-group.ts for the counting rules. */
  async addBudgetSubcategory(userId: string, raw: { label?: unknown; parentId?: unknown; counts?: unknown }, now: number) {
    const { meta } = await this.requireMember(userId);
    if (!meta.budget) throw badRequest("Only budget challenges have spending subcategories");
    if (meta.ownerId !== userId) throw forbidden("Only the group owner can add subcategories");
    if (groupStatus(meta, now) === "archived") throw badRequest("This challenge has ended");
    return this.budget.addSubcategory(meta, raw);
  }

  /** For the Worker before it sends this member's spending (services/budget-sync.ts). Null when the group takes none. */
  async budgetPushTarget(userId: string, now: number): Promise<BudgetPushTarget | null> {
    const { meta, me } = await this.requireMember(userId);
    return this.budget.pushTarget(meta, me, groupStatus(meta, now) === "archived");
  }

  /** A member's days, already filtered by the Worker; re-checked here. */
  async receiveBudgetDays(userId: string, days: unknown, now: number): Promise<{ stored: string[] }> {
    const { meta, me } = await this.requireMember(userId);
    if (groupStatus(meta, now) === "archived") return { stored: [] };
    return this.budget.receiveDays(meta, me, days, now);
  }

  /**
   * A member's row on this budget challenge's latest published board (the final results once
   * it has ended), for their profile; who may see it is decided there. Null before the first
   * board, for hustle challenges and for non-members.
   */
  async budgetStanding(userId: string): Promise<BudgetStanding | null> {
    const meta = await this.meta();
    if (!meta.budget || !(await this.members()).some((m) => m.userId === userId)) return null;
    const { weeks, final } = await this.budget.snapshots();
    const board = final ?? weeks[0];
    const row = board?.cumulative.find((r) => r.userId === userId);
    if (!board || !row) return null;
    return { groupId: meta.id, name: meta.name, rank: row.rank, memberCount: board.cumulative.length, pctLeft: row.pctLeft, weekEnd: board.weekEnd, final: board.final };
  }

  /** The member hid their spending split by category (privacy); also applies after they left. */
  async hideBudgetSplit(userId: string): Promise<void> {
    if ((await this.meta()).budget) await this.budget.hideSplit(userId);
  }

  /** Published budget boards, newest first, and the final results once the challenge has ended. */
  async budgetSnapshots(userId: string): Promise<{ weeks: BudgetSnapshot[]; final: BudgetSnapshot | null }> {
    const { meta } = await this.requireMember(userId);
    if (!meta.budget) throw badRequest("Only budget challenges have budget boards");
    return this.budget.snapshots();
  }

  /** Members' days and shared entries, for the live board and the feed. */
  async spending(userId: string): Promise<GroupSpendingData> {
    const { meta, members } = await this.requireMember(userId);
    if (!meta.budget) throw badRequest("Only budget challenges have spending");
    return this.budget.spending(members);
  }

  /** A member's own budget, in personal mode, until the challenge starts. */
  async setMyBudget(userId: string, raw: unknown, now: number): Promise<void> {
    const { meta } = await this.requireMember(userId);
    await this.budget.setMyBudget(meta, userId, raw, now);
  }

  /** Any member may add a category (see QUESTIONS.md). */
  async addCategory(userId: string, label: string, now: number): Promise<Category> {
    const { meta } = await this.requireMember(userId);
    if (groupStatus(meta, now) === "archived") throw badRequest("This challenge has ended");
    const existing = (await this.store.get<Category[]>("categories")) ?? [];
    const r = validateCustomCategory(label, existing);
    if (!r.ok) throw badRequest(r.error);
    await this.store.put("categories", [...existing, r.value]);
    return r.value;
  }

  // ----- entries -----

  async addEntry(user: UserRef, raw: { id: string; createdAt: number } & Record<string, unknown>, now: number): Promise<GroupEntry> {
    const { meta } = await this.requireMember(user.userId);
    // Only "archived" is a hard stop. An "upcoming" status is computed from the UTC date,
    // so it must not block someone whose local date already reached the start; the
    // date-window + future-date checks below decide whether the entry's date is allowed.
    if (groupStatus(meta, now) === "archived") throw badRequest(`"${meta.name}" has ended and no longer accepts entries`);
    if (challengeTypeOf(meta) === "budget") throw badRequest(`${meta.name} is a budget challenge: log spending on the Spending page`);
    const customCategories = (await this.store.get<Category[]>("categories")) ?? [];
    const v = validateEntryInput(raw, now, {
      customCategories,
      window: { startDate: meta.startDate, endDate: meta.endDate },
    });
    if (!v.ok) throw badRequest(`${meta.name}: ${v.error}`);
    const tracksExpenses = meta.trackExpenses === true;
    if (!tracksExpenses && v.value.amountCents === 0) {
      throw badRequest(`${meta.name} doesn't track expenses, so an entry needs an amount earned`);
    }
    if (await this.store.get(`entry:${raw.id}`)) throw conflict("Entry already recorded");
    const entry: StoredGroupEntry = {
      id: raw.id,
      userId: user.userId,
      username: user.username,
      amountCents: v.value.amountCents,
      // Expenses stay private unless the group is scored on profit.
      ...(tracksExpenses ? { expenseCents: v.value.expenseCents } : {}),
      categoryId: v.value.categoryId,
      date: v.value.date,
      createdAt: raw.createdAt,
      shareNote: v.value.shareNote,
      ...(v.value.shareNote && v.value.note ? { note: v.value.note } : {}),
    };
    await this.store.put(`entry:${entry.id}`, entry);
    return toPublicEntry(entry);
  }

  async removeEntry(userId: string, entryId: string, now: number): Promise<void> {
    const e = await this.store.get<StoredGroupEntry>(`entry:${entryId}`);
    if (!e || e.userId !== userId) return; // idempotent: nothing of theirs to remove
    if (isEntryDateLocked(e.date, now)) throw badRequest("That week's leaderboard has already been published");
    const meta = await this.meta();
    if (meta.archivedAt !== null) throw badRequest("This challenge has ended");
    await this.store.delete(`entry:${entryId}`);
  }

  private async allEntries(): Promise<StoredGroupEntry[]> {
    return (await this.store.list<StoredGroupEntry>({ prefix: "entry:" })).map(([, e]) => e);
  }

  async listEntries(userId: string): Promise<GroupEntry[]> {
    await this.requireMember(userId);
    return (await this.allEntries())
      .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt)
      .map(toPublicEntry);
  }

  // ----- leaderboard -----

  async snapshots(userId: string): Promise<{ weeks: WeeklySnapshot[]; final: WeeklySnapshot | null } | { weeks: BudgetSnapshot[]; final: BudgetSnapshot | null }> {
    const { meta } = await this.requireMember(userId);
    if (meta.budget) return this.budget.snapshots();
    const weeks = (await this.store.list<WeeklySnapshot>({ prefix: "snap:", reverse: true })).map(([, s]) => s);
    const final = (await this.store.get<WeeklySnapshot>("final")) ?? null;
    return { weeks, final };
  }

  /**
   * Called daily by the cron. Publishes every week whose publish time has passed
   * and is not yet published (so a missed cron run self-heals), then archives the
   * group once its end date arrives. Idempotent.
   */
  async tick(now: number): Promise<TickResult> {
    const meta = await this.meta();
    const members = await this.members();
    const refs = members.map(({ userId, username }) => ({ userId, username }));
    const lastDay = addDays(meta.endDate, -1);
    const firstWeek = weekIdForDate(meta.startDate);
    const lastWeek = weekIdForDate(lastDay);
    const latest = latestPublishableWeek(now);
    const target = latest < lastWeek ? latest : lastWeek;

    let entries: LedgerEntry[] | null = null;
    let scoring: BudgetMember[] | null = null;
    let published: WeeklySnapshot | null = null;
    let budgetPublished: BudgetSnapshot | null = null;
    let week = meta.lastPublishedWeek ? addDays(meta.lastPublishedWeek, 7) : firstWeek;
    for (; week <= target; week = addDays(week, 7)) {
      if (meta.budget) {
        scoring ??= await this.budget.scoringMembers(meta, members);
        budgetPublished = await this.budget.publish(meta, scoring, week, now, false);
      } else {
        entries ??= await this.allEntries();
        published = buildWeeklySnapshot(week, refs, entries, now, false, metricFor(meta.trackExpenses));
        await this.store.put(`snap:${week}`, published);
      }
      meta.lastPublishedWeek = week;
    }

    if (meta.archivedAt === null && toIsoDate(now) >= meta.endDate) {
      meta.archivedAt = now;
      if (meta.budget) {
        scoring ??= await this.budget.scoringMembers(meta, members);
        await this.budget.publish(meta, scoring, lastWeek, now, true);
      } else {
        entries ??= await this.allEntries();
        await this.store.put("final", buildWeeklySnapshot(lastWeek, refs, entries, now, true, metricFor(meta.trackExpenses)));
      }
    }
    await this.store.put("meta", meta);

    return {
      name: meta.name,
      published,
      budgetPublished,
      memberIds: members.map((m) => m.userId),
      done: meta.archivedAt !== null && meta.lastPublishedWeek === lastWeek,
    };
  }

  // ----- account deletion -----

  /**
   * Removes every trace of `userId` from this group: membership, entries, chat messages,
   * and their rows in published leaderboards (the rest are re-ranked). If they owned the
   * group, the longest-standing member takes over. If nobody is left, the group's data is
   * deleted entirely and `empty` is true so the caller can wipe the object and its invite.
   * Safe to repeat.
   */
  async purgeUser(userId: string): Promise<{ empty: boolean; inviteCode: string | null }> {
    const meta = await this.store.get<GroupMeta>("meta");
    if (!meta) return { empty: true, inviteCode: null };
    const members = (await this.members()).filter((m) => m.userId !== userId);

    for (const [key, e] of await this.store.list<StoredGroupEntry>({ prefix: "entry:" })) {
      if (e.userId === userId) await this.store.delete(key);
    }
    for (const [key, m] of await this.store.list<ChatMessage>({ prefix: "msg:" })) {
      if (m.userId === userId) await this.store.delete(key);
    }

    if (members.length === 0) {
      const all = await this.store.list<unknown>({});
      for (const [key] of all) await this.store.delete(key);
      return { empty: true, inviteCode: meta.inviteCode };
    }

    const remaining = await this.allEntries();
    for (const [key, snap] of await this.store.list<WeeklySnapshot>({ prefix: "snap:" })) {
      await this.store.put(key, removeFromSnapshot(snap, userId, remaining));
    }
    const final = await this.store.get<WeeklySnapshot>("final");
    if (final) await this.store.put("final", removeFromSnapshot(final, userId, remaining));
    await this.budget.purgeUser(userId);

    if (meta.ownerId === userId) {
      const heir = [...members].sort((a, b) => a.joinedAt - b.joinedAt)[0] as GroupMember;
      meta.ownerId = heir.userId;
      await this.store.put("meta", meta);
    }
    await this.store.put(
      "members",
      members.map((m) => ({ ...m, role: m.userId === meta.ownerId ? "owner" : "member" }) satisfies GroupMember),
    );
    return { empty: false, inviteCode: null };
  }

  // ----- chat -----

  async postMessage(user: UserRef, text: unknown, id: string, now: number): Promise<ChatMessage> {
    const { meta } = await this.requireMember(user.userId);
    if (meta.archivedAt !== null) throw badRequest("This challenge has ended; chat is read-only");
    const v = validateChatText(text);
    if (!v.ok) throw badRequest(v.error);
    const rl = slidingWindow(this.chatHistory.get(user.userId) ?? [], now, CHAT_RATE_LIMIT, CHAT_RATE_WINDOW_MS);
    this.chatHistory.set(user.userId, rl.history);
    if (!rl.allowed) throw new AppError(429, "Slow down - you're sending messages too quickly");
    const msg: ChatMessage = { id, userId: user.userId, username: user.username, text: v.value, sentAt: now };
    await this.store.put(chatKey(now, id), msg);
    return msg;
  }

  /** One message plus the group's name, for a member reporting it. */
  async getMessage(userId: string, id: string): Promise<{ message: ChatMessage; groupName: string }> {
    const { meta } = await this.requireMember(userId);
    for (const [, m] of await this.store.list<ChatMessage>({ prefix: "msg:" })) if (m.id === id) return { message: m, groupName: meta.name };
    throw new AppError(404, "Message not found");
  }

  /** Newest-last page of messages strictly older than `before` (a message sentAt). */
  async listMessages(userId: string, before: number | null, limit = 50): Promise<ChatMessage[]> {
    await this.requireMember(userId);
    const capped = Math.min(Math.max(limit, 1), 200);
    const rows = await this.store.list<ChatMessage>({
      prefix: "msg:",
      reverse: true,
      limit: capped,
      ...(before !== null ? { end: chatKey(before, "") } : {}),
    });
    return rows.map(([, m]) => m).reverse();
  }

  async isMember(userId: string): Promise<boolean> {
    return (await this.members()).some((m) => m.userId === userId);
  }
}

export function chatKey(sentAt: number, id: string): string {
  return `msg:${String(sentAt).padStart(15, "0")}:${id}`;
}

function toPublicEntry(e: StoredGroupEntry): GroupEntry {
  const { shareNote: _shareNote, ...rest } = e;
  return rest;
}
