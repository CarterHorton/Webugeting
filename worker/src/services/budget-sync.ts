import { groupSpendingDays, type BudgetPushTarget, type GroupSpendingDay } from "../../../shared/budget-group";
import { addDays, type DateWindow } from "../../../shared/time";
import type { SpendingLedger } from "./spending-service";

/**
 * Getting a member's spending to their budget challenges (docs/ARCHITECTURE.md "Budget
 * challenges"). Every spending entry counts in every active budget challenge the user is in,
 * so whenever a date changes (an entry, a check-in, a recurring entry, joining) the Worker
 * re-sends that whole day to each of them. Each group gets the day already filtered to what it
 * counts (shared/budget-group.ts `groupSpendingDays`), so nothing else leaves the user's object.
 *
 * The ports are the Durable Object calls, so tests can wire real services together.
 */
export interface BudgetSyncPorts {
  /** The user's budget challenges (from their group list). */
  budgetGroupIds(): Promise<string[]>;
  /** What the group counts and which days it scores for this member; null when it takes no spending (ended, or not a member). */
  target(groupId: string): Promise<BudgetPushTarget | null>;
  ledger(range: DateWindow): Promise<SpendingLedger>;
  push(groupId: string, days: GroupSpendingDay[]): Promise<void>;
}

export interface SyncReport {
  pushed: number;
  errors: string[];
}

/**
 * Sends `dates` (whole days, replacing what each group had) to every budget challenge, or only
 * to `onlyGroupIds`. One failing group doesn't stop the others.
 */
export async function syncSpendingDays(ports: BudgetSyncPorts, dates: readonly string[], onlyGroupIds?: readonly string[]): Promise<SyncReport> {
  const report: SyncReport = { pushed: 0, errors: [] };
  if (dates.length === 0) return report;
  const groupIds = onlyGroupIds ?? (await ports.budgetGroupIds());
  const ledgers = new Map<string, Promise<SpendingLedger>>();
  const ledgerFor = (range: DateWindow) => {
    const key = `${range.startDate}/${range.endDate}`;
    if (!ledgers.has(key)) ledgers.set(key, ports.ledger(range));
    return ledgers.get(key) as Promise<SpendingLedger>;
  };
  for (const groupId of groupIds) {
    try {
      const target = await ports.target(groupId);
      if (!target) continue;
      const from = target.joinDate > target.startDate ? target.joinDate : target.startDate;
      const days = [...new Set(dates)].filter((d) => d >= from && d < target.endDate).sort();
      if (days.length === 0) continue;
      const ledger = await ledgerFor({ startDate: days[0] as string, endDate: addDays(days[days.length - 1] as string, 1) });
      await ports.push(groupId, groupSpendingDays(ledger, target, days));
      report.pushed++;
    } catch (e) {
      report.errors.push(`${groupId}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return report;
}
