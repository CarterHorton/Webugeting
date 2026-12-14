import { addDays } from "../../../shared/time";
import type { PrivateEntry } from "../../../shared/types";
import { AppError, badRequest } from "../errors";
import { globalContributionCents, RETAIN_DAYS } from "./global-stats-service";

/**
 * Deleting an account can't be undone, so the person must type their username exactly.
 * Accounts with a password must also enter it (checked by the caller, with the login lockout).
 */
export function checkDeletionConfirmation(body: Record<string, unknown>, username: string, hasPassword: boolean): string | null {
  const typed = String(body.confirm ?? "").trim().replace(/^@/, "").toLowerCase();
  if (typed !== username) throw badRequest(`Type your username (${username}) to confirm`);
  if (!hasPassword) return null;
  const password = typeof body.password === "string" ? body.password : "";
  if (!password) throw badRequest("Enter your password to confirm");
  return password;
}

/**
 * One unit of the background purge that runs after someone deletes their account.
 * Each step is safe to repeat, so a batch that fails part-way can simply run again.
 */
export type DeletionStep =
  /** Take their shared earnings back out of the anonymous app-wide totals. */
  | { kind: "global"; categoryId: string; date: string; cents: number; entries?: number }
  /** Remove them from a group (entries, chat, leaderboards); deletes the group if they were the last member. */
  | { kind: "group"; groupId: string }
  /** Remove them from another user's friends, requests, blocks, invites and inbox. */
  | { kind: "person"; userId: string }
  /** Delete the whole direct-message conversation with this person. */
  | { kind: "dm"; peerId: string };

export interface DeletionInput {
  entries: readonly PrivateEntry[];
  /** Current groups plus every group they ever left. */
  groupIds: readonly string[];
  /** Friends, requests, blocks, and people who blocked them. */
  connectedUserIds: readonly string[];
  /** Everyone they have a direct-message conversation with. */
  conversationPeerIds: readonly string[];
  today: string;
}

/** Everything that must happen outside the user's own object, in the order it runs. */
export function planDeletion(input: DeletionInput): DeletionStep[] {
  const steps: DeletionStep[] = [];

  // Only shared entries were ever counted, and days older than RETAIN_DAYS are already gone.
  const oldest = addDays(input.today, -RETAIN_DAYS);
  // Every shared entry was counted toward the privacy floor, even one that added no money.
  const totals = new Map<string, { cents: number; entries: number }>();
  for (const e of input.entries) {
    if (e.groupIds.length === 0 || e.date < oldest) continue;
    const key = `${e.date}|${e.categoryId}`;
    const t = totals.get(key) ?? { cents: 0, entries: 0 };
    t.cents += globalContributionCents(e);
    t.entries += 1;
    totals.set(key, t);
  }
  for (const [key, { cents, entries }] of totals) {
    const [date = "", categoryId = ""] = key.split("|");
    steps.push({ kind: "global", categoryId, date, cents, entries });
  }

  const groups = new Set([...input.groupIds, ...input.entries.flatMap((e) => e.groupIds)]);
  for (const groupId of groups) steps.push({ kind: "group", groupId });
  for (const peerId of new Set(input.conversationPeerIds)) steps.push({ kind: "dm", peerId });
  for (const userId of new Set([...input.connectedUserIds, ...input.conversationPeerIds])) steps.push({ kind: "person", userId });
  return steps;
}

export interface DeletionPorts {
  /** `entries` is 0 for a step planned before entries were counted. */
  subtractGlobal(categoryId: string, date: string, cents: number, entries: number): Promise<void>;
  purgeGroup(groupId: string): Promise<void>;
  forgetPerson(userId: string): Promise<void>;
  deleteConversation(peerId: string): Promise<void>;
}

/**
 * Runs up to `max` steps and returns what's left. Stops at the first failure (leaving that
 * step first in line) so the caller can retry later. A person or group that no longer exists
 * (404) counts as done.
 */
export async function runDeletionSteps(steps: readonly DeletionStep[], ports: DeletionPorts, max: number): Promise<{ remaining: DeletionStep[]; error?: unknown }> {
  let i = 0;
  for (; i < steps.length && i < max; i++) {
    const step = steps[i] as DeletionStep;
    try {
      if (step.kind === "global") await ports.subtractGlobal(step.categoryId, step.date, step.cents, step.entries ?? 0);
      else if (step.kind === "group") await ports.purgeGroup(step.groupId);
      else if (step.kind === "person") await ports.forgetPerson(step.userId);
      else await ports.deleteConversation(step.peerId);
    } catch (e) {
      if (e instanceof AppError && e.status === 404) continue;
      return { remaining: steps.slice(i), error: e };
    }
  }
  return { remaining: steps.slice(i) };
}
