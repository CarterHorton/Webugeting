import { err, ok, type Result } from "./result";

/** Largest single entry accepted: $1,000,000.00. Keeps totals far below Number.MAX_SAFE_INTEGER. */
export const MAX_ENTRY_CENTS = 100_000_000;

/**
 * Parse user-typed dollars ("12", "12.5", "$1,234.56") into integer cents.
 * All money is stored and summed as integer cents to avoid floating-point drift.
 */
export function parseDollarsToCents(input: string, opts: { allowZero?: boolean } = {}): Result<number> {
  const cleaned = input.trim().replace(/^\$/, "").replace(/,/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) {
    return err("Enter an amount like 25 or 25.50");
  }
  const [whole = "0", frac = ""] = cleaned.split(".");
  const cents = Number(whole) * 100 + Number(frac.padEnd(2, "0"));
  return validateAmountCents(cents, opts);
}

/** `allowZero` is for expense fields and for revenue on a day that only had expenses. */
export function validateAmountCents(cents: unknown, opts: { allowZero?: boolean } = {}): Result<number> {
  if (typeof cents !== "number" || !Number.isSafeInteger(cents)) {
    return err("Amount must be a whole number of cents");
  }
  if (cents < 0) return err("Amount cannot be negative");
  if (cents === 0 && !opts.allowZero) return err("Amount must be greater than $0.00");
  if (cents > MAX_ENTRY_CENTS) return err("Amount cannot exceed $1,000,000.00 per entry");
  return ok(cents);
}

export function formatCents(cents: number): string {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  const dollars = Math.floor(abs / 100).toLocaleString("en-US");
  const rem = String(abs % 100).padStart(2, "0");
  return `${sign}$${dollars}.${rem}`;
}
