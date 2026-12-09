import type { EmailMessage } from "./email";
import { weeklyLeaderEmail } from "./email";
import type { TickResult } from "./services/group-service";

/**
 * Daily job (cron "0 9 * * *" = 09:00 UTC). On Sundays the group ticks publish
 * the week that just ended; every day they archive groups that have ended, and
 * the global top-5 categories are refreshed.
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
}

export interface CronReport {
  groupsTicked: number;
  snapshotsPublished: number;
  emailsSent: number;
  groupsRetired: number;
  errors: string[];
}

export async function runDaily(deps: CronDeps, now: number): Promise<CronReport> {
  const report: CronReport = { groupsTicked: 0, snapshotsPublished: 0, emailsSent: 0, groupsRetired: 0, errors: [] };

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
      if (tick.published) {
        report.snapshotsPublished++;
        for (const userId of tick.memberIds) {
          try {
            const contact = await deps.getNotificationEmail(userId);
            if (!contact) continue;
            await deps.sendEmail(weeklyLeaderEmail(contact.email, tick.name, deps.groupUrl(groupId), tick.published));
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
