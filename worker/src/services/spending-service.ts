import { validateSpendingInput, type SpendingEntry } from "../../../shared/spending";
import {
  validateEssentialOverride,
  validatePersonalSubcategory,
  type EssentialOverride,
  type PersonalSubcategory,
} from "../../../shared/spending-categories";
import { DAY_MS, isEntryDateLocked, isoDateToMs, type DateWindow } from "../../../shared/time";
import { badRequest, notFound } from "../errors";
import type { EncryptedStore } from "../storage/encrypted-store";

/**
 * One user's personal budgeting data, in the user's own encrypted store (docs/BUDGET_CHALLENGE.md §2-3).
 *
 * Storage keys hold only dates and random ids (account deletion erases the whole store):
 * - `spend:<date>:<entryId>`  spending entries, range-listable by date
 * - `spendcats`               personal subcategories (one list)
 * - `essentials`              the private essential/non-essential override
 */
export interface SpendingSetup {
  subcategories: PersonalSubcategory[];
  essentials: EssentialOverride;
}

/** Longest date range one listing may cover. */
export const MAX_RANGE_DAYS = 400;

const LOCKED = "That week's leaderboard has already been published; its entries are locked";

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

  /** Entries dated in [startDate, endDate), newest first. */
  async listEntries(range: DateWindow): Promise<SpendingEntry[]> {
    checkRange(range);
    const rows = await this.store.list<SpendingEntry>({ start: `spend:${range.startDate}`, end: `spend:${range.endDate}` });
    return rows.map(([, e]) => e).sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt);
  }

  async deleteEntry(date: string, id: string, now: number): Promise<SpendingEntry> {
    const key = entryKey(date, id);
    const e = await this.store.get<SpendingEntry>(key);
    if (!e) throw notFound("Entry not found");
    if (isEntryDateLocked(e.date, now)) throw badRequest(LOCKED);
    await this.store.delete(key);
    return e;
  }

  // ----- personal subcategories and the essential override -----

  async setup(): Promise<SpendingSetup> {
    return { subcategories: await this.subcategories(), essentials: (await this.store.get<EssentialOverride>("essentials")) ?? {} };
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
