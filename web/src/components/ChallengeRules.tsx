import type { ReactNode } from "react";
import type { BudgetPeriod } from "../../../shared/budget";
import { budgetRulesSentence, type BudgetMode, type WhatCounts } from "../../../shared/budget-group";
import type { ChallengeType } from "../../../shared/challenge";
import { parseDollarsToCents } from "../../../shared/money";
import { SPENDING_CATEGORIES, type SpendingCategoryId } from "../../../shared/spending-categories";

/**
 * Everything the create flow needs to know about one challenge type's rules.
 * To add a type's rules step, add an entry to CHALLENGE_RULES (and the type to
 * CREATABLE_CHALLENGE_TYPES in shared/challenge.ts); CreateGroup needs no changes.
 */
export interface ChallengeRules<R> {
  /** Answers before the owner touches anything. */
  initial: R;
  /** The Rules step's controls. */
  Panel: (p: { rules: R; onChange: (rules: R) => void }) => ReactNode;
  /** One plain sentence for the Review step, e.g. "Everyone gets $300/month for non-essentials; ranked by % left." */
  summary: (rules: R) => string;
  /** The fields these rules add to POST /api/groups. */
  body: (rules: R) => Record<string, unknown>;
  /** A message that keeps the owner on the Rules step, or null. The server re-checks everything. */
  error?: (rules: R) => string | null;
}

/** One line under each card on the Type step. */
export const CHALLENGE_PITCH: Record<ChallengeType, string> = {
  hustle: "Rank by money earned from side hustles.",
  budget: "Rank by how much of a spending budget you didn't spend.",
};

interface HustleRules {
  trackExpenses: boolean;
}

const hustle: ChallengeRules<HustleRules> = {
  initial: { trackExpenses: false },
  Panel: ({ rules, onChange }) => (
    <label className="check">
      <input type="checkbox" checked={rules.trackExpenses} onChange={(e) => onChange({ trackExpenses: e.target.checked })} />
      <span>
        Track expenses and rank by profit
        <span className="hint"> Members also log what they spent (supplies, gas, fees). The leaderboard ranks earned minus spent. Can be changed until the first entry is logged.</span>
      </span>
    </label>
  ),
  summary: (r) =>
    r.trackExpenses
      ? "Everyone logs what they earn and spend on side hustles; ranked by profit (earned − spent)."
      : "Everyone logs what they earn from side hustles; ranked by money earned.",
  body: (r) => ({ trackExpenses: r.trackExpenses }),
};

export interface BudgetRulesAnswers {
  whatCounts: WhatCounts;
  categoryIds: SpendingCategoryId[];
  mode: BudgetMode;
  period: BudgetPeriod;
  /** As typed, in dollars. */
  amount: string;
}

const WHAT_COUNTS_CHOICES: { value: WhatCounts; label: string; hint: string }[] = [
  { value: "non-essentials", label: "Non-essentials only", hint: "Dining, coffee, shopping, entertainment and the rest. Rent, groceries and bills don't count." },
  { value: "everything", label: "Everything", hint: "Every purchase counts, essentials included." },
  { value: "custom", label: "Only the categories I tick", hint: "For example a no-takeout month: just Dining & takeout and Coffee & snacks." },
];

const PERIOD_LABEL: Record<BudgetPeriod, string> = { week: "week", month: "month", challenge: "whole challenge" };

function budgetCents(a: BudgetRulesAnswers) {
  return parseDollarsToCents(a.amount);
}

/** Converts the Rules step's answers to the shape shared/budget-group.ts validates. */
function budgetBody(a: BudgetRulesAnswers) {
  const cents = budgetCents(a);
  return {
    whatCounts: a.whatCounts,
    categoryIds: a.whatCounts === "custom" ? a.categoryIds : [],
    mode: a.mode,
    period: a.period,
    amountCents: cents.ok ? cents.value : null,
  };
}

const budget: ChallengeRules<BudgetRulesAnswers> = {
  initial: { whatCounts: "non-essentials", categoryIds: [], mode: "shared", period: "month", amount: "" },
  Panel: ({ rules, onChange }) => {
    const set = (patch: Partial<BudgetRulesAnswers>) => onChange({ ...rules, ...patch });
    const toggle = (id: SpendingCategoryId) =>
      set({ categoryIds: rules.categoryIds.includes(id) ? rules.categoryIds.filter((c) => c !== id) : [...rules.categoryIds, id] });
    return (
      <>
        <fieldset className="choices compact">
          <legend>What counts toward the score</legend>
          {WHAT_COUNTS_CHOICES.map((c) => (
            <label key={c.value} className={`choice${rules.whatCounts === c.value ? " on" : ""}`}>
              <input type="radio" className="sr-only" name="whatCounts" checked={rules.whatCounts === c.value} onChange={() => set({ whatCounts: c.value })} />
              <span>{c.label}</span>
              <span className="hint">{c.hint}</span>
            </label>
          ))}
        </fieldset>
        {rules.whatCounts === "custom" && (
          <fieldset className="category-ticks">
            <legend className="sr-only">Categories that count</legend>
            {SPENDING_CATEGORIES.map((c) => (
              <label key={c.id} className="check">
                <input type="checkbox" checked={rules.categoryIds.includes(c.id)} onChange={() => toggle(c.id)} />
                {c.label}
              </label>
            ))}
          </fieldset>
        )}
        <fieldset className="choices compact">
          <legend>Budget</legend>
          <label className={`choice${rules.mode === "shared" ? " on" : ""}`}>
            <input type="radio" className="sr-only" name="mode" checked={rules.mode === "shared"} onChange={() => set({ mode: "shared" })} />
            <span>One budget for everyone</span>
          </label>
          <label className={`choice${rules.mode === "personal" ? " on" : ""}`}>
            <input type="radio" className="sr-only" name="mode" checked={rules.mode === "personal"} onChange={() => set({ mode: "personal" })} />
            <span>Everyone sets their own when they join</span>
            <span className="hint">Budgets are visible to the group and lock when the challenge starts.</span>
          </label>
        </fieldset>
        <div className="row">
          <label>
            {rules.mode === "shared" ? "Budget amount" : "Your budget"}
            <input inputMode="decimal" value={rules.amount} onChange={(e) => set({ amount: e.target.value })} placeholder="300" />
          </label>
          <label>
            Per
            <select value={rules.period} onChange={(e) => set({ period: e.target.value as BudgetPeriod })}>
              {(Object.keys(PERIOD_LABEL) as BudgetPeriod[]).map((p) => <option key={p} value={p}>{PERIOD_LABEL[p]}</option>)}
            </select>
          </label>
        </div>
        <p className="muted small">What counts locks when the first spending is logged. Ranked by % of the budget left. Days with nothing entered count as $0, and purchases can be entered for earlier days until the week becomes official on Sunday.</p>
      </>
    );
  },
  summary: (a) => {
    const cents = budgetCents(a);
    return budgetRulesSentence({
      whatCounts: a.whatCounts,
      categoryIds: a.categoryIds,
      mode: a.mode,
      period: a.period,
      amountCents: a.mode === "shared" && cents.ok ? cents.value : null,
    });
  },
  body: (a) => ({ budget: budgetBody(a) }),
  error: (a) => {
    if (a.whatCounts === "custom" && a.categoryIds.length === 0) return "Tick at least one category that counts";
    const cents = budgetCents(a);
    return cents.ok ? null : cents.error;
  },
};

/** Rules per type. A type without an entry can't be created from the UI yet. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- each entry is typed by its own rules shape
export const CHALLENGE_RULES: Partial<Record<ChallengeType, ChallengeRules<any>>> = { hustle, budget };
