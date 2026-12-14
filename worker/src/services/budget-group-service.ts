import { buildBudgetSnapshot, removeFromBudgetSnapshot, type BudgetMember, type BudgetSnapshot } from "../../../shared/budget";
import {
  applyBudgetRulesPatch,
  budgetMembers,
  BUDGETS_LOCKED,
  validateBudgetAmount,
  isEmptySpendingDay,
  validateGroupSpendingDay,
  validateGroupSubcategory,
  withoutSplit,
  type BudgetPushTarget,
  type BudgetRules,
  type GroupSpendingDay,
  type GroupSubcategory,
  type NewBudgetRules,
} from "../../../shared/budget-group";
import { addDays, FUTURE_ENTRY_GRACE_DAYS, isEntryDateLocked, isValidIsoDate, toIsoDate } from "../../../shared/time";
import type { BudgetGroupView, GroupMember, GroupSpendingData } from "../../../shared/types";
import { badRequest } from "../errors";
import type { EncryptedStore } from "../storage/encrypted-store";
import type { GroupMeta } from "./group-service";

/**
 * The budget-challenge half of a GroupDO (docs/BUDGET_CHALLENGE.md §3-7), over the same
 * encrypted store as GroupService, which owns membership and access checks and calls in here.
 *
 * Storage keys (ids and dates only):
 * - `meta.budget`, `meta.budgetDataAt`  the rules, and when the first spending data arrived (in the group's meta record)
 * - `budgets`                           personal mode: userId → that member's budget amount in cents
 * - `subcats`                           group subcategories (one list)
 * - `bday:<userId>:<date>`              one member's day as this group sees it (`GroupSpendingDay`):
 *                                       counting totals (per category, or only the total if the member
 *                                       hides the split), logged / check-in, and their shared entries
 * - `bsnap:<weekId>`, `bfinal`          published budget boards (scores only) and the final results
 */
export class BudgetGroupService {
  constructor(private readonly store: EncryptedStore) {}

  /** At creation: the owner's own budget, in personal mode. */
  async init(ownerId: string, budget: NewBudgetRules): Promise<void> {
    if (budget.rules.mode === "personal") await this.store.put("budgets", { [ownerId]: budget.ownerBudgetCents });
  }

  private async personalBudgets(): Promise<Record<string, number>> {
    return (await this.store.get<Record<string, number>>("budgets")) ?? {};
  }

  async view(meta: GroupMeta, members: readonly GroupMember[], now: number): Promise<BudgetGroupView | undefined> {
    const rules = meta.budget;
    if (!rules) return undefined;
    const personal = rules.mode === "personal" ? await this.personalBudgets() : {};
    const budgets: Record<string, number> = {};
    for (const m of members) {
      const amount = rules.mode === "shared" ? rules.amountCents : personal[m.userId];
      if (typeof amount === "number") budgets[m.userId] = amount;
    }
    return { budgets, budgetsLocked: budgetsLocked(meta, now), rulesLocked: rulesLocked(meta), subcategories: await this.subcategories() };
  }

  async subcategories(): Promise<GroupSubcategory[]> {
    return (await this.store.get<GroupSubcategory[]>("subcats")) ?? [];
  }

  /** Owner-only (checked by the caller), at any time while the challenge runs. */
  async addSubcategory(meta: GroupMeta, raw: { label?: unknown; parentId?: unknown; counts?: unknown }): Promise<GroupSubcategory> {
    if (!meta.budget) throw badRequest("Only budget challenges have spending subcategories");
    const existing = await this.subcategories();
    const v = validateGroupSubcategory(raw, existing, meta.budget, { rulesLocked: rulesLocked(meta) });
    if (!v.ok) throw badRequest(v.error);
    await this.store.put("subcats", [...existing, v.value]);
    return v.value;
  }

  /**
   * Checked before someone joins. Personal mode needs their budget, which is saved with
   * `saveJoinBudget` once they are a member. Shared mode ignores whatever was sent.
   */
  checkJoinBudget(meta: GroupMeta, raw: unknown): number | null {
    if (meta.budget?.mode !== "personal") return null;
    if (raw === undefined || raw === null) throw badRequest("Set your budget to join");
    const v = validateBudgetAmount(raw);
    if (!v.ok) throw badRequest(v.error);
    return v.value;
  }

  async saveJoinBudget(userId: string, cents: number | null): Promise<void> {
    if (cents === null) return;
    await this.store.put("budgets", { ...(await this.personalBudgets()), [userId]: cents });
  }

  /** A member changing their own budget: personal mode, before the start, and not as a late joiner. */
  async setMyBudget(meta: GroupMeta, userId: string, raw: unknown, now: number): Promise<void> {
    if (meta.budget?.mode !== "personal") throw badRequest("This challenge has one budget for everyone");
    if (budgetsLocked(meta, now)) throw badRequest(BUDGETS_LOCKED);
    const v = validateBudgetAmount(raw);
    if (!v.ok) throw badRequest(v.error);
    await this.saveJoinBudget(userId, v.value);
  }

  // ----- spending (sent by the Worker, services/budget-sync.ts) -----

  /** What the Worker needs to filter a member's spending for this group; null once it takes none. */
  async pushTarget(meta: GroupMeta, member: GroupMember, archived: boolean): Promise<BudgetPushTarget | null> {
    if (!meta.budget || archived) return null;
    return {
      groupId: meta.id,
      rules: { whatCounts: meta.budget.whatCounts, categoryIds: meta.budget.categoryIds },
      subcategories: await this.subcategories(),
      startDate: meta.startDate,
      endDate: meta.endDate,
      joinDate: toIsoDate(member.joinedAt),
    };
  }

  /**
   * Stores whole days for one member, replacing what was there (an empty day deletes it).
   * Every day is re-checked against what this group counts. Days outside the challenge,
   * before the member joined, too far ahead, or in a week already published are skipped,
   * so a late push (a recurring entry catching up) can never change a published result.
   * The first non-empty day locks what counts.
   */
  async receiveDays(meta: GroupMeta, member: GroupMember, raw: unknown, now: number): Promise<{ stored: string[] }> {
    if (!meta.budget) throw badRequest("Only budget challenges take spending");
    if (!Array.isArray(raw) || raw.length > 400) throw badRequest("Invalid days");
    const subs = await this.subcategories();
    const days: GroupSpendingDay[] = [];
    for (const d of raw) {
      const v = validateGroupSpendingDay(d, meta.budget, subs);
      if (!v.ok) throw badRequest(v.error);
      days.push(v.value);
    }
    const joinDate = toIsoDate(member.joinedAt);
    const latest = addDays(toIsoDate(now), FUTURE_ENTRY_GRACE_DAYS);
    const published = meta.lastPublishedWeek ? addDays(meta.lastPublishedWeek, 6) : "";
    const stored: string[] = [];
    let first = false;
    for (const day of days) {
      const d = day.date;
      if (!isValidIsoDate(d) || d < meta.startDate || d >= meta.endDate || d < joinDate || d > latest) continue;
      if (isEntryDateLocked(d, now) || d <= published) continue;
      const key = dayKey(member.userId, d);
      if (isEmptySpendingDay(day)) await this.store.delete(key);
      else {
        await this.store.put(key, day);
        first ||= meta.budgetDataAt === undefined;
      }
      stored.push(d);
    }
    if (first) await this.store.put("meta", { ...meta, budgetDataAt: now } satisfies GroupMeta);
    return { stored };
  }

  /**
   * The member stopped sharing their split by category: every day stored for them keeps only
   * its total, including days in published weeks (which never change otherwise).
   */
  async hideSplit(userId: string): Promise<void> {
    for (const [key, day] of await this.store.list<GroupSpendingDay>({ prefix: `bday:${userId}:` })) await this.store.put(key, withoutSplit(day));
  }

  /** Every member's stored days (scores are computed from these) and the shared entries feed, newest first. */
  async spending(members: readonly GroupMember[]): Promise<GroupSpendingData> {
    const names = new Map(members.map((m) => [m.userId, m.username]));
    const days: GroupSpendingData["days"] = [];
    const feed: GroupSpendingData["feed"] = [];
    for (const [key, day] of await this.store.list<GroupSpendingDay>({ prefix: "bday:" })) {
      const userId = key.split(":")[1] as string;
      const username = names.get(userId);
      if (username === undefined) continue; // left the group
      const { shared, ...facts } = day;
      days.push({ userId, ...facts });
      for (const s of shared) feed.push({ ...s, userId, username });
    }
    feed.sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt);
    return { days, feed };
  }

  // ----- official boards (GroupService.tick) -----

  /** Every member with a budget, ready to score from the stored days. */
  async scoringMembers(meta: GroupMeta, members: readonly GroupMember[]): Promise<BudgetMember[]> {
    if (!meta.budget) return [];
    const view = await this.view(meta, members, 0);
    const days = (await this.spending(members)).days;
    return budgetMembers(members, view?.budgets ?? {}, meta.budget.period, { startDate: meta.startDate, endDate: meta.endDate }, days);
  }

  /** Freezes week `weekId` (every day in it is now past and locked), or the final results. */
  async publish(meta: GroupMeta, scoring: readonly BudgetMember[], weekId: string, now: number, final: boolean): Promise<BudgetSnapshot> {
    const snap = buildBudgetSnapshot(weekId, scoring, { startDate: meta.startDate, endDate: meta.endDate }, now, final);
    await this.store.put(final ? "bfinal" : `bsnap:${weekId}`, snap);
    return snap;
  }

  async snapshots(): Promise<{ weeks: BudgetSnapshot[]; final: BudgetSnapshot | null }> {
    const weeks = (await this.store.list<BudgetSnapshot>({ prefix: "bsnap:", reverse: true })).map(([, s]) => s);
    return { weeks, final: (await this.store.get<BudgetSnapshot>("bfinal")) ?? null };
  }

  /** Account deletion: their days, budget and rows in published boards go; the rest are re-ranked. */
  async purgeUser(userId: string): Promise<void> {
    for (const [key] of await this.store.list<unknown>({ prefix: `bday:${userId}:` })) await this.store.delete(key);
    for (const [key, snap] of await this.store.list<BudgetSnapshot>({ prefix: "bsnap:" })) await this.store.put(key, removeFromBudgetSnapshot(snap, userId));
    const final = await this.store.get<BudgetSnapshot>("bfinal");
    if (final) await this.store.put("bfinal", removeFromBudgetSnapshot(final, userId));
    const budgets = await this.store.get<Record<string, number>>("budgets");
    if (budgets && userId in budgets) {
      const { [userId]: _gone, ...rest } = budgets;
      await this.store.put("budgets", rest);
    }
  }

  /** Owner-only (checked by the caller). Returns the meta with the new rules; the caller stores it. */
  updateRules(meta: GroupMeta, raw: unknown, now: number): GroupMeta {
    if (!meta.budget) throw badRequest("This isn't a budget challenge");
    const r = applyBudgetRulesPatch(meta.budget, raw, { rulesLocked: rulesLocked(meta), budgetsLocked: budgetsLocked(meta, now) });
    if (!r.ok) throw badRequest(r.error);
    return { ...meta, budget: r.value satisfies BudgetRules };
  }
}

/** Budgets lock when the challenge starts (UTC date); late joiners set theirs once, when joining. */
export function budgetsLocked(meta: Pick<GroupMeta, "startDate">, now: number): boolean {
  return toIsoDate(now) >= meta.startDate;
}

/** What counts (and subcategory settings) lock at the group's first spending data. */
export function rulesLocked(meta: Pick<GroupMeta, "budgetDataAt">): boolean {
  return meta.budgetDataAt !== undefined;
}

function dayKey(userId: string, date: string): string {
  return `bday:${userId}:${date}`;
}
