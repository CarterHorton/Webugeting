import type { BudgetPeriod } from "./budget";
import { slugifyCategory } from "./categories";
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

export const BUDGETS_LOCKED = "Budgets are locked once the challenge starts";
export const WHAT_COUNTS_LOCKED = "What counts is locked once spending has been logged";

/**
 * The owner changing the rules after creation. What counts may change until the group's first
 * spending data arrives; the shared amount and the period until the challenge starts. The
 * budget type (shared / personal) never changes: members' own budgets depend on it.
 */
export function applyBudgetRulesPatch(
  current: BudgetRules,
  raw: unknown,
  locks: { rulesLocked: boolean; budgetsLocked: boolean },
): Result<BudgetRules> {
  if (!raw || typeof raw !== "object") return err("Nothing to update");
  const p = raw as Record<string, unknown>;
  if (p.mode !== undefined && p.mode !== current.mode) return err("The budget type can't change after creation");
  const countsChange = p.whatCounts !== undefined || p.categoryIds !== undefined;
  const budgetChange = p.amountCents !== undefined || p.period !== undefined;
  if (!countsChange && !budgetChange) return err("Nothing to update");
  if (countsChange && locks.rulesLocked) return err(WHAT_COUNTS_LOCKED);
  if (budgetChange && locks.budgetsLocked) return err(BUDGETS_LOCKED);
  if (current.mode === "personal" && p.amountCents !== undefined) return err("Members set their own budgets in this challenge");
  const whatCounts = p.whatCounts ?? current.whatCounts;
  const merged = {
    whatCounts,
    categoryIds: p.categoryIds ?? (whatCounts === "custom" ? current.categoryIds : []),
    mode: current.mode,
    period: p.period ?? current.period,
    // Personal mode has no shared amount; any valid placeholder passes validation and is dropped.
    amountCents: current.mode === "shared" ? (p.amountCents ?? current.amountCents) : 1,
  };
  const v = validateBudgetRules(merged);
  return v.ok ? ok(v.value.rules) : v;
}

/**
 * A subcategory the owner of a budget challenge made under a base category (§3). Members who
 * pick it still store the base category; only this group sees the subcategory.
 */
export interface GroupSubcategory {
  id: string;
  label: string;
  parentId: SpendingCategoryId;
  /** Set only when it counts differently from its parent; otherwise it follows the parent. */
  counts?: boolean;
}

export const MAX_GROUP_SUBCATEGORIES = 30;
export const GROUP_SUBCATEGORY_ID_RE = /^g-[a-z0-9-]{1,40}$/;

export function subcategoryCounts(sub: Pick<GroupSubcategory, "parentId" | "counts">, rules: Pick<BudgetRules, "whatCounts" | "categoryIds">): boolean {
  return sub.counts ?? countingIds(rules).includes(sub.parentId);
}

/**
 * A new group subcategory. It inherits its parent's setting; a different setting is allowed
 * only before the group's first spending data (`rulesLocked`), after which a requested
 * difference is refused. Asking for the parent's own setting is never an override.
 */
export function validateGroupSubcategory(
  raw: { label?: unknown; parentId?: unknown; counts?: unknown },
  existing: readonly GroupSubcategory[],
  rules: Pick<BudgetRules, "whatCounts" | "categoryIds">,
  locks: { rulesLocked: boolean },
): Result<GroupSubcategory> {
  if (!isSpendingCategoryId(raw.parentId)) return err("Unknown category");
  const parentId = raw.parentId;
  const label = typeof raw.label === "string" ? raw.label.trim().replace(/\s+/g, " ") : "";
  if (label.length < 2 || label.length > 32) return err("Subcategory name must be 2-32 characters");
  if (!/^[A-Za-z0-9 &'\-/]+$/.test(label)) return err("Subcategory name may use letters, numbers, spaces and & ' - /");
  const id = `g-${slugifyCategory(label)}`.slice(0, 42);
  if (!GROUP_SUBCATEGORY_ID_RE.test(id)) return err("Subcategory name needs a letter or number");
  if (existing.some((s) => s.id === id || s.label.toLowerCase() === label.toLowerCase())) return err("That subcategory already exists");
  if (existing.length >= MAX_GROUP_SUBCATEGORIES) return err(`A challenge can have at most ${MAX_GROUP_SUBCATEGORIES} subcategories`);
  const inherited = countingIds(rules).includes(parentId);
  const differs = typeof raw.counts === "boolean" && raw.counts !== inherited;
  if (differs && locks.rulesLocked) {
    // Requested after the lock: refused only when it asks to differ from the parent.
    return err("A subcategory can only count differently from its category before any spending is logged");
  }
  return ok({ id, label, parentId, ...(differs ? { counts: raw.counts as boolean } : {}) });
}
