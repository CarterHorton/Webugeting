import { globalCategoryId } from "../../../shared/categories";
import { scoreCents, topCategories } from "../../../shared/leaderboard";
import { addDays, toIsoDate } from "../../../shared/time";
import type { GlobalStats } from "../../../shared/types";
import type { EncryptedStore } from "../storage/encrypted-store";

/** Trailing window for "most profitable categories right now" (see QUESTIONS.md). */
export const GLOBAL_WINDOW_DAYS = 30;
/** Daily totals older than this are deleted when the top 5 is published. */
export const RETAIN_DAYS = 60;

/** What a shared entry adds to "most profitable categories": earned minus spent, never below zero. */
export function globalContributionCents(e: { amountCents: number; expenseCents?: number }): number {
  return Math.max(0, scoreCents(e, "profit"));
}

type DayTotals = Record<string, number>;

/**
 * Anonymous app-wide totals per category per day. No user ids are stored here.
 * Recomputed into the public top-5 once a day by the cron.
 */
export class GlobalStatsService {
  constructor(private readonly store: EncryptedStore) {}

  /** Positive to add an entry, negative to remove one. */
  async record(categoryId: string, amountCents: number, date: string): Promise<void> {
    const key = `day:${date}`;
    const day = (await this.store.get<DayTotals>(key)) ?? {};
    const cat = globalCategoryId(categoryId);
    day[cat] = Math.max(0, (day[cat] ?? 0) + amountCents);
    await this.store.put(key, day);
  }

  async publish(now: number): Promise<GlobalStats> {
    const today = toIsoDate(now);
    const from = addDays(today, -(GLOBAL_WINDOW_DAYS - 1));
    const totals = new Map<string, number>();
    for (const [key, day] of await this.store.list<DayTotals>({ prefix: "day:" })) {
      const date = key.slice(4);
      if (date < addDays(today, -RETAIN_DAYS)) {
        await this.store.delete(key);
        continue;
      }
      if (date < from) continue;
      for (const [cat, cents] of Object.entries(day)) totals.set(cat, (totals.get(cat) ?? 0) + cents);
    }
    const stats: GlobalStats = { updatedAt: now, windowDays: GLOBAL_WINDOW_DAYS, top: topCategories(totals, 5) };
    await this.store.put("published", stats);
    return stats;
  }

  async get(): Promise<GlobalStats> {
    return (await this.store.get<GlobalStats>("published")) ?? { updatedAt: null, windowDays: GLOBAL_WINDOW_DAYS, top: [] };
  }
}
