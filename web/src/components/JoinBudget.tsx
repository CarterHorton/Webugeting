import type { BudgetPeriod } from "../../../shared/budget";
import { budgetRulesSentence, type BudgetRules } from "../../../shared/budget-group";
import { parseDollarsToCents } from "../../../shared/money";
import type { Result } from "../../../shared/result";

export const BUDGET_PERIOD_PHRASE: Record<BudgetPeriod, string> = { week: "per week", month: "per month", challenge: "for the whole challenge" };

/** True when joining needs the joiner's own budget amount. */
export function needsOwnBudget(rules: BudgetRules | undefined): rules is BudgetRules {
  return rules?.mode === "personal";
}

/** The body for a join request: `{}` or `{ budgetCents }`, or the reason the typed amount isn't usable. */
export function joinBody(rules: BudgetRules | undefined, amount: string): Result<Record<string, unknown>> {
  if (!needsOwnBudget(rules)) return { ok: true, value: {} };
  const cents = parseDollarsToCents(amount);
  return cents.ok ? { ok: true, value: { budgetCents: cents.value } } : cents;
}

/**
 * A budget challenge's rules for someone about to join, and the field for their own budget
 * when everyone sets their own. Budgets are visible to the group and lock at the start.
 */
export function JoinBudget({ rules, amount, onAmount }: { rules: BudgetRules; amount: string; onAmount: (v: string) => void }) {
  return (
    <div className="stack">
      <p>{budgetRulesSentence(rules)}</p>
      {needsOwnBudget(rules) && (
        <>
          <label>
            {`Your budget ${BUDGET_PERIOD_PHRASE[rules.period]}`}
            <input inputMode="decimal" value={amount} onChange={(e) => onAmount(e.target.value)} placeholder="300" />
          </label>
          <p className="hint">The group sees your budget. It can't change once the challenge starts.</p>
        </>
      )}
    </div>
  );
}
