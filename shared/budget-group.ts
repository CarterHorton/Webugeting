import type { BudgetPeriod } from "./budget";
import { formatCents, validateAmountCents } from "./money";
import { err, ok, type Result } from "./result";
import {
  isSpendingCategoryId,
  NON_ESSENTIAL_IDS,
  SPENDING_CATEGORY_IDS,
  spendingCategoryLabel,
  type SpendingCategoryId,
} from "./spending-categories";

/**
 * A budget challenge's rules (docs/BUDGET_CHALLENGE.md §4-5): what counts toward the score and
 * the budget. Pure, shared by the create flow, the join page and the Worker.
 */
export type WhatCounts = "non-essentials" | "everything" | "custom";
export type BudgetMode = "shared" | "personal";

const WHAT_COUNTS: readonly WhatCounts[] = ["non-essentials", "everything", "custom"];
const MODES: readonly BudgetMode[] = ["shared", "personal"];
const PERIODS: readonly BudgetPeriod[] = ["week", "month", "challenge"];

export interface BudgetRules {
  whatCounts: WhatCounts;
  /** The base categories that count, for "custom" only (empty otherwise). */
  categoryIds: SpendingCategoryId[];
  /** One budget for everyone, or each member sets their own when joining. */
  mode: BudgetMode;
  /** Group-wide in both modes: personal budgets differ only in amount. */
  period: BudgetPeriod;
  /** Everyone's amount in shared mode; null in personal mode. */
  amountCents: number | null;
}

/** What the create flow sends: the rules plus the owner's own budget (the shared amount in shared mode). */
export interface NewBudgetRules {
  rules: BudgetRules;
  ownerBudgetCents: number;
}

export function validateBudgetAmount(raw: unknown): Result<number> {
  const amount = validateAmountCents(raw);
  return amount.ok ? amount : err(`Budget: ${amount.error}`);
}

/** The Rules step's answers. `amountCents` is the shared amount, or the owner's own in personal mode. */
export function validateBudgetRules(raw: unknown): Result<NewBudgetRules> {
  if (!raw || typeof raw !== "object") return err("Choose what counts and the budget");
  const r = raw as Record<string, unknown>;
  if (!WHAT_COUNTS.includes(r.whatCounts as WhatCounts)) return err("Choose what counts");
  const whatCounts = r.whatCounts as WhatCounts;
  let categoryIds: SpendingCategoryId[] = [];
  if (whatCounts === "custom") {
    const ids = Array.isArray(r.categoryIds) ? r.categoryIds : [];
    if (ids.length === 0) return err("Tick at least one category that counts");
    if (!ids.every(isSpendingCategoryId)) return err("Unknown category");
    categoryIds = [...new Set(ids)];
  }
  if (!MODES.includes(r.mode as BudgetMode)) return err("Choose one shared budget or personal budgets");
  const mode = r.mode as BudgetMode;
  if (!PERIODS.includes(r.period as BudgetPeriod)) return err("Choose a budget period");
  const amount = validateBudgetAmount(r.amountCents);
  if (!amount.ok) return amount;
  return ok({
    rules: { whatCounts, categoryIds, mode, period: r.period as BudgetPeriod, amountCents: mode === "shared" ? amount.value : null },
    ownerBudgetCents: amount.value,
  });
}

/** The base categories whose spending counts toward the score. */
export function countingIds(rules: Pick<BudgetRules, "whatCounts" | "categoryIds">): readonly SpendingCategoryId[] {
  if (rules.whatCounts === "everything") return SPENDING_CATEGORY_IDS;
  if (rules.whatCounts === "custom") return rules.categoryIds;
  return NON_ESSENTIAL_IDS;
}

/** "$300" for whole dollars, "$125.50" otherwise. */
export function shortDollars(cents: number): string {
  return formatCents(cents).replace(/\.00$/, "");
}

function joinAnd(items: readonly string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

export function whatCountsPhrase(rules: Pick<BudgetRules, "whatCounts" | "categoryIds">): string {
  if (rules.whatCounts === "everything") return "all spending";
  if (rules.whatCounts === "custom") return joinAnd(rules.categoryIds.map(spendingCategoryLabel));
  return "non-essentials";
}

const PER: Record<BudgetPeriod, string> = { week: "/week", month: "/month", challenge: " for the whole challenge" };
const ADJECTIVE: Record<BudgetPeriod, string> = { week: "weekly", month: "monthly", challenge: "whole-challenge" };

/** A budget amount with its period, e.g. "$300/month". */
export function budgetAmountPhrase(cents: number, period: BudgetPeriod): string {
  return `${shortDollars(cents)}${PER[period]}`;
}

/** One plain sentence for the Review step and the group and join pages. */
export function budgetRulesSentence(rules: BudgetRules): string {
  const who =
    rules.mode === "shared" && rules.amountCents !== null
      ? `Everyone gets ${budgetAmountPhrase(rules.amountCents, rules.period)}`
      : `Everyone sets their own ${ADJECTIVE[rules.period]} budget`;
  return `${who} for ${whatCountsPhrase(rules)}; ranked by % left.`;
}
