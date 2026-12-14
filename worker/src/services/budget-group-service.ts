import type { NewBudgetRules } from "../../../shared/budget-group";
import { toIsoDate } from "../../../shared/time";
import type { BudgetGroupView, GroupMember } from "../../../shared/types";
import type { EncryptedStore } from "../storage/encrypted-store";
import type { GroupMeta } from "./group-service";

/**
 * The budget-challenge half of a GroupDO (docs/BUDGET_CHALLENGE.md §3-7), over the same
 * encrypted store as GroupService, which owns membership and calls in here.
 *
 * Storage keys (ids and dates only):
 * - `meta.budget`   the rules (in the group's meta record)
 * - `budgets`       personal mode: userId → that member's budget amount in cents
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
    return { budgets, budgetsLocked: budgetsLocked(meta, now) };
  }
}

/** Budgets lock when the challenge starts (UTC date); late joiners set theirs once, when joining. */
export function budgetsLocked(meta: Pick<GroupMeta, "startDate">, now: number): boolean {
  return toIsoDate(now) >= meta.startDate;
}
