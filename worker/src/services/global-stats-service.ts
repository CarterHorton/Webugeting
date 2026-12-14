import { globalCategoryId } from "../../../shared/categories";
import { scoreCents, topCategories } from "../../../shared/leaderboard";
import { addDays, toIsoDate } from "../../../shared/time";
import type { GlobalStats } from "../../../shared/types";
import type { EncryptedStore } from "../storage/encrypted-store";

/** Trailing window for "most profitable categories right now" (see QUESTIONS.md). */
export const GLOBAL_WINDOW_DAYS = 30;
/** Daily totals older than this are deleted when the top 5 is published. */
export const RETAIN_DAYS = 60;
/**
 * The top 5 stays unpublished until the window holds at least this many shared entries. With only
 * a few people logging, a category total is close to one person's earnings, so the "anonymous"
 * numbers would give them away.
 */
export const MIN_GLOBAL_ENTRIES = 100;

/** What a shared entry adds to "most profitable categories": earned minus spent, never below zero. */
export function globalContributionCents(e: { amountCents: number; expenseCents?: number }): number {
  return Math.max(0, scoreCents(e, "profit"));
}

type DayTotals = Record<string, number>;

/**
 * Where the public top 5 is kept. Snapshots under the older "published" key were saved before the
 * privacy floor existed, so they are never served and are deleted at the next publish.
 */
const PUBLISHED_KEY = "published-floored";
const LEGACY_PUBLISHED_KEY = "published";

/**
 * Anonymous app-wide totals per category per day. No user ids are stored here.
 * Recomputed into the public top-5 once a day by the cron.
 */
export class GlobalStatsService {
  constructor(private readonly store: EncryptedStore) {}

  /** Positive to add entries, negative to remove them. `entries` is how many entries the change covers. */
  async record(categoryId: string, amountCents: number, date: string, entries: number): Promise<void> {
    const key = `day:${date}`;
    const day = (await this.store.get<DayTotals>(key)) ?? {};
    const cat = globalCategoryId(categoryId);
    day[cat] = Math.max(0, (day[cat] ?? 0) + amountCents);
    await this.store.put(key, day);
    if (entries !== 0) {
      const countKey = `count:${date}`;
      await this.store.put(countKey, Math.max(0, ((await this.store.get<number>(countKey)) ?? 0) + entries));
    }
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
    let entries = 0;
    for (const [key, n] of await this.store.list<number>({ prefix: "count:" })) {
      const date = key.slice(6);
      if (date < addDays(today, -RETAIN_DAYS)) {
        await this.store.delete(key);
        continue;
      }
      if (date >= from) entries += n;
    }
    const top = entries >= MIN_GLOBAL_ENTRIES ? topCategories(totals, 5) : [];
    const stats: GlobalStats = { updatedAt: now, windowDays: GLOBAL_WINDOW_DAYS, top };
    await this.store.put(PUBLISHED_KEY, stats);
    await this.store.delete(LEGACY_PUBLISHED_KEY);
    return stats;
  }

  async get(): Promise<GlobalStats> {
    return (await this.store.get<GlobalStats>(PUBLISHED_KEY)) ?? { updatedAt: null, windowDays: GLOBAL_WINDOW_DAYS, top: [] };
  }
}
