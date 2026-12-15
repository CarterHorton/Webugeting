import { validateSpendingInput, type CheckIn, type SpendingEntry } from "../../../shared/spending";
import {
  validateEssentialOverride,
  validatePersonalSubcategory,
  type EssentialOverride,
  type PersonalSubcategory,
} from "../../../shared/spending-categories";
import { dueDates, MAX_RECURRING_RULES, validateRecurringInput, type RecurringRule } from "../../../shared/recurring";
import {
  addDays,
  DAY_MS,
  isEntryDateLocked,
  isoDateToMs,
  isWithinPersonalHistory,
  PERSONAL_HISTORY_DAYS,
  toIsoDate,
  validateEntryDate,
  type DateWindow,
} from "../../../shared/time";
import { validateMonthlyBudget } from "../../../shared/monthly-budget";
import { badRequest, notFound } from "../errors";
import type { EncryptedStore } from "../storage/encrypted-store";

/**
 * One user's personal budgeting data, in the user's own encrypted store (docs/BUDGET_CHALLENGE.md §2-3).
 *
 * Storage keys hold only dates and random ids (account deletion erases the whole store):
 * - `spend:<date>:<entryId>`  spending entries, range-listable by date
 * - `checkin:<date>`          check-ins ("No counted spending today")
 * - `spendcats`               personal subcategories (one list)
 * - `essentials`              the private essential/non-essential override
 * - `monthbudget`             the private monthly budget, in cents (shared/monthly-budget.ts)
 * - `rule:<ruleId>`           recurring spending rules; their entries use the id `<ruleId>-<date>`
 */
/** A user's spending and check-ins for a date range (shared/spending.ts `DayLedger`). */
export interface SpendingLedger {
  entries: SpendingEntry[];
  checkIns: CheckIn[];
}

export interface SpendingSetup {
  subcategories: PersonalSubcategory[];
  essentials: EssentialOverride;
  rules: RecurringRule[];
  /** The private monthly budget; null when not set. */
  monthlyBudgetCents: number | null;
}

/** Longest date range one listing may cover. */
export const MAX_RANGE_DAYS = 400;

const LOCKED = "That week's leaderboard has already been published; its entries are locked";
export const TOO_OLD = `Entries older than ${PERSONAL_HISTORY_DAYS} days can't be changed`;

export class SpendingService {
  constructor(
    private readonly store: EncryptedStore,
    /** Writes are refused for an account that no longer exists, so a racing request can't recreate data. */
    private readonly isActive: () => Promise<boolean> = async () => true,
  ) {}

  private async requireActive(): Promise<void> {
    if (!(await this.isActive())) throw notFound("User not found");
  }

  // ----- entries -----

  async addEntry(raw: unknown, id: string, now: number): Promise<SpendingEntry> {
    await this.requireActive();
    const v = validateSpendingInput(raw, now, await this.subcategories());
    if (!v.ok) throw badRequest(v.error);
    const entry: SpendingEntry = { id, ...v.value, createdAt: now };
    await this.store.put(entryKey(entry.date, id), entry);
    return entry;
  }

  /** Entries (newest first) and check-ins (oldest first) dated in [startDate, endDate). */
  async ledger(range: DateWindow): Promise<SpendingLedger> {
    checkRange(range);
    const rows = await this.store.list<SpendingEntry>({ start: `spend:${range.startDate}`, end: `spend:${range.endDate}` });
    const checkIns = await this.store.list<CheckIn>({ start: `checkin:${range.startDate}`, end: `checkin:${range.endDate}` });
    return {
      entries: rows.map(([, e]) => e).sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt),
      checkIns: checkIns.map(([, c]) => c),
    };
  }

  async deleteEntry(date: string, id: string, now: number): Promise<SpendingEntry> {
    const key = entryKey(date, id);
    const e = await this.store.get<SpendingEntry>(key);
    if (!e) throw notFound("Entry not found");
    // Not locked by published weeks: challenges keep what they already have (budget-sync.ts).
    if (!isWithinPersonalHistory(e.date, now)) throw badRequest(TOO_OLD);
    await this.store.delete(key);
    return e;
  }

  // ----- check-ins -----

  /** One per date: checking in again keeps the first one. */
  async checkIn(date: string, now: number): Promise<CheckIn> {
    await this.requireActive();
    const v = validateEntryDate(date, now);
    if (!v.ok) throw badRequest(v.error);
    const existing = await this.store.get<CheckIn>(`checkin:${v.value}`);
    if (existing) return existing;
    const c: CheckIn = { date: v.value, createdAt: now };
    await this.store.put(`checkin:${c.date}`, c);
    return c;
  }

  async removeCheckIn(date: string, now: number): Promise<void> {
    if (!(await this.store.get<CheckIn>(`checkin:${date}`))) throw notFound("Check-in not found");
    if (isEntryDateLocked(date, now)) throw badRequest(LOCKED);
    await this.store.delete(`checkin:${date}`);
  }

  // ----- personal subcategories and the essential override -----

  async setup(): Promise<SpendingSetup> {
    return {
      subcategories: await this.subcategories(),
      essentials: (await this.store.get<EssentialOverride>("essentials")) ?? {},
      rules: await this.rules(),
      monthlyBudgetCents: (await this.store.get<number>("monthbudget")) ?? null,
    };
  }

  private async subcategories(): Promise<PersonalSubcategory[]> {
    return (await this.store.get<PersonalSubcategory[]>("spendcats")) ?? [];
  }

  async addSubcategory(raw: { label?: unknown; parentId?: unknown }): Promise<PersonalSubcategory> {
    await this.requireActive();
    const existing = await this.subcategories();
    const v = validatePersonalSubcategory(raw, existing);
    if (!v.ok) throw badRequest(v.error);
    await this.store.put("spendcats", [...existing, v.value]);
    return v.value;
  }

  /** Entries that used it keep the id and show under the base category. */
  async removeSubcategory(id: string): Promise<void> {
    await this.store.put("spendcats", (await this.subcategories()).filter((s) => s.id !== id));
  }

  async setEssentials(raw: unknown): Promise<EssentialOverride> {
    await this.requireActive();
    const v = validateEssentialOverride(raw);
    if (!v.ok) throw badRequest(v.error);
    await this.store.put("essentials", v.value);
    return v.value;
  }

  async setMonthlyBudget(raw: unknown): Promise<number | null> {
    await this.requireActive();
    const v = validateMonthlyBudget(raw);
    if (!v.ok) throw badRequest(v.error);
    if (v.value === null) await this.store.delete("monthbudget");
    else await this.store.put("monthbudget", v.value);
    return v.value;
  }

  // ----- recurring rules -----

  private async rules(): Promise<RecurringRule[]> {
    return (await this.store.list<RecurringRule>({ prefix: "rule:" })).map(([, r]) => r).sort((a, b) => a.createdAt - b.createdAt);
  }

  /** Saves the rule and creates its entry right away if it is due today. */
  async addRule(raw: unknown, id: string, now: number): Promise<RecurringRule> {
    await this.requireActive();
    if ((await this.rules()).length >= MAX_RECURRING_RULES) throw badRequest(`You can have at most ${MAX_RECURRING_RULES} repeating entries`);
    const v = validateRecurringInput(raw, toIsoDate(now), await this.subcategories());
    if (!v.ok) throw badRequest(v.error);
    const rule: RecurringRule = { id, ...v.value, createdAt: now, doneThrough: addDays(v.value.startDate, -1) };
    await this.store.put(`rule:${id}`, rule);
    await this.runRecurring(now);
    return (await this.store.get<RecurringRule>(`rule:${id}`)) ?? rule;
  }

  /** Stops future entries; ones already created stay. */
  async removeRule(id: string): Promise<void> {
    if (!(await this.store.get(`rule:${id}`))) throw notFound("Repeating entry not found");
    await this.store.delete(`rule:${id}`);
  }

  /**
   * Creates every entry due up to today (UTC) that hasn't been created yet. Idempotent: entry
   * ids are derived from the rule and date, and each rule remembers how far it has run, so a
   * rerun or a crash part-way never duplicates, and a deleted entry is not brought back.
   */
  async runRecurring(now: number): Promise<{ created: number; rules: number; dates: string[] }> {
    if (!(await this.isActive())) return { created: 0, rules: 0, dates: [] };
    const today = toIsoDate(now);
    const rules = await this.rules();
    let created = 0;
    const dates = new Set<string>();
    for (const rule of rules) {
      if (rule.doneThrough >= today) continue;
      for (const date of dueDates(rule.schedule, addDays(rule.doneThrough, 1), today)) {
        const id = `${rule.id}-${date}`;
        if (await this.store.get(entryKey(date, id))) continue;
        const { schedule: _s, startDate: _d, doneThrough: _t, id: _id, createdAt: _c, ...details } = rule;
        const entry: SpendingEntry = { id, ...details, date, createdAt: now, recurringRuleId: rule.id };
        await this.store.put(entryKey(date, id), entry);
        created++;
        dates.add(date);
      }
      await this.store.put(`rule:${rule.id}`, { ...rule, doneThrough: today } satisfies RecurringRule);
    }
    // The dates entries were created on, so the Worker can send them to budget challenges.
    return { created, rules: rules.length, dates: [...dates].sort() };
  }
}

function entryKey(date: string, id: string): string {
  return `spend:${date}:${id}`;
}

function checkRange(range: DateWindow): void {
  const start = isoDateToMs(range.startDate);
  const end = isoDateToMs(range.endDate);
  if (Number.isNaN(start) || Number.isNaN(end) || end <= start) throw badRequest("Invalid date range");
  if ((end - start) / DAY_MS > MAX_RANGE_DAYS) throw badRequest(`A date range can cover at most ${MAX_RANGE_DAYS} days`);
}
