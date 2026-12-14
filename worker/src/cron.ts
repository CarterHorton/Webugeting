import type { EmailMessage } from "./email";
import { budgetLeaderEmail, weeklyLeaderEmail } from "./email";
import type { TickResult } from "./services/group-service";

/**
 * Daily job (cron "0 9 * * *" = 09:00 UTC). On Sundays the group ticks publish
 * the week that just ended; every day they archive groups that have ended, the
 * global top-5 categories are refreshed, and due recurring spending entries are created (and
 * sent to the user's budget challenges).
 *
 * Dependencies are injected so the orchestration is unit-testable.
 */
export interface CronDeps {
  publishGlobal(now: number): Promise<void>;
  listActiveGroups(): Promise<string[]>;
  tickGroup(groupId: string, now: number): Promise<TickResult>;
  retireGroup(groupId: string): Promise<void>;
  getNotificationEmail(userId: string): Promise<{ email: string; username: string } | null>;
  sendEmail(msg: EmailMessage): Promise<void>;
  groupUrl(groupId: string): string;
  /** Users with recurring spending rules, and creating their due entries (services/spending-service.ts). */
  listRecurringUsers(): Promise<string[]>;
  runRecurring(userId: string, now: number): Promise<{ created: number; rules: number; dates: string[] }>;
  forgetRecurringUser(userId: string): Promise<void>;
  /** Sends a user's changed dates to their budget challenges (services/budget-sync.ts). */
  syncSpending(userId: string, dates: string[], now: number): Promise<void>;
}

export interface CronReport {
  groupsTicked: number;
  snapshotsPublished: number;
  emailsSent: number;
  groupsRetired: number;
  recurringCreated: number;
  errors: string[];
}

export async function runDaily(deps: CronDeps, now: number): Promise<CronReport> {
  const report: CronReport = { groupsTicked: 0, snapshotsPublished: 0, emailsSent: 0, groupsRetired: 0, recurringCreated: 0, errors: [] };

  // Recurring spending first, so anything published today already includes it. Idempotent and
  // catches up after missed runs (each rule remembers how far it has run).
  try {
    for (const userId of await deps.listRecurringUsers()) {
      try {
        const r = await deps.runRecurring(userId, now);
        report.recurringCreated += r.created;
        // Before the group ticks, so this week's recurring spending is in what gets published.
        if (r.dates.length > 0) await deps.syncSpending(userId, r.dates, now);
        // No rules left (all removed, or the account was deleted): stop visiting this user.
        if (r.rules === 0) await deps.forgetRecurringUser(userId);
      } catch (e) {
        report.errors.push(`recurring ${userId}: ${String(e)}`);
      }
    }
  } catch (e) {
    report.errors.push(`recurring: ${String(e)}`);
  }

  try {
    await deps.publishGlobal(now);
  } catch (e) {
    report.errors.push(`global: ${String(e)}`);
  }

  for (const groupId of await deps.listActiveGroups()) {
    // One failing group must not stop the others.
    try {
      const tick = await deps.tickGroup(groupId, now);
      report.groupsTicked++;
      const { published, budgetPublished } = tick;
      const emailFor = published
        ? (to: string) => weeklyLeaderEmail(to, tick.name, deps.groupUrl(groupId), published)
        : budgetPublished
          ? (to: string) => budgetLeaderEmail(to, tick.name, deps.groupUrl(groupId), budgetPublished)
          : null;
      if (emailFor) {
        report.snapshotsPublished++;
        for (const userId of tick.memberIds) {
          try {
            const contact = await deps.getNotificationEmail(userId);
            if (!contact) continue;
            await deps.sendEmail(emailFor(contact.email));
            report.emailsSent++;
          } catch (e) {
            report.errors.push(`email ${groupId}/${userId}: ${String(e)}`);
          }
        }
      }
      if (tick.done) {
        await deps.retireGroup(groupId);
        report.groupsRetired++;
      }
    } catch (e) {
      report.errors.push(`group ${groupId}: ${String(e)}`);
    }
  }
  return report;
}
