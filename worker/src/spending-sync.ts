import type { Env } from "./env";
import { unwrap } from "./errors";
import { resendAfterSplitChange, syncSpendingDays, type BudgetSyncPorts, type SyncReport } from "./services/budget-sync";

/** The Durable Object calls behind services/budget-sync.ts for one user. */
function ports(env: Env, userId: string, now: number): BudgetSyncPorts {
  const user = env.USERS.get(env.USERS.idFromName(userId));
  const group = (id: string) => env.GROUPS.get(env.GROUPS.idFromName(id));
  return {
    budgetGroupIds: async () => (await unwrap(user.listGroups())).filter((g) => g.type === "budget").map((g) => g.id),
    target: (groupId) => unwrap(group(groupId).budgetPushTarget(userId, now)),
    ledger: (range) => unwrap(user.spendingLedger(range)),
    push: async (groupId, days) => void (await unwrap(group(groupId).receiveBudgetDays(userId, days, now))),
    splitByCategory: async () => (await unwrap(user.getMe())).privacy.showSpendingTotals.members,
    hideSplit: async (groupId) => void (await unwrap(group(groupId).hideBudgetSplit(userId))),
  };
}

/**
 * Sends a user's changed dates to their budget challenges. The spending itself is already
 * saved, so a failure here is logged, not returned: the next change to that date resends it.
 */
export async function syncUserSpending(env: Env, userId: string, dates: readonly string[], now: number, onlyGroupIds?: readonly string[]): Promise<SyncReport> {
  try {
    const report = await syncSpendingDays(ports(env, userId, now), dates, onlyGroupIds);
    if (report.errors.length > 0) console.error("budget sync failed for some groups", report.errors.length);
    return report;
  } catch (e) {
    console.error("budget sync failed", e instanceof Error ? e.message : "unknown");
    return { pushed: 0, errors: [String(e)] };
  }
}

/** After the user changes whether their budget challenges see their spending split by category. Logged, not returned, like the sync above. */
export async function resendSpendingSplit(env: Env, userId: string, now: number): Promise<SyncReport> {
  try {
    const report = await resendAfterSplitChange(ports(env, userId, now), now);
    if (report.errors.length > 0) console.error("budget split resend failed for some groups", report.errors.length);
    return report;
  } catch (e) {
    console.error("budget split resend failed", e instanceof Error ? e.message : "unknown");
    return { pushed: 0, errors: [String(e)] };
  }
}
