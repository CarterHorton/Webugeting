import { describe, expect, it } from "vitest";
import { formatCents, parseDollarsToCents, validateAmountCents } from "../../shared/money";

describe("parseDollarsToCents", () => {
  it.each([
    ["12", 1200],
    ["12.5", 1250],
    ["12.05", 1205],
    ["$1,234.56", 123456],
    ["  0.01 ", 1],
  ])("parses %s", (input, cents) => {
    expect(parseDollarsToCents(input)).toEqual({ ok: true, value: cents });
  });

  it.each(["", "abc", "1.234", "-5", "1e3", "12.", "$"])("rejects %s", (input) => {
    expect(parseDollarsToCents(input).ok).toBe(false);
  });

  it("rejects zero and amounts over $1M", () => {
    expect(parseDollarsToCents("0").ok).toBe(false);
    expect(parseDollarsToCents("1000000.01").ok).toBe(false);
    expect(parseDollarsToCents("1000000").ok).toBe(true);
  });

  it("does not suffer floating-point drift", () => {
    expect(parseDollarsToCents("0.29")).toEqual({ ok: true, value: 29 });
    expect(parseDollarsToCents("1.15")).toEqual({ ok: true, value: 115 });
  });
});

describe("validateAmountCents", () => {
  it("rejects non-integers and non-numbers", () => {
    expect(validateAmountCents(10.5).ok).toBe(false);
    expect(validateAmountCents("100").ok).toBe(false);
    expect(validateAmountCents(Number.NaN).ok).toBe(false);
  });
});

describe("formatCents", () => {
  it("formats with separators and two decimals", () => {
    expect(formatCents(123456)).toBe("$1,234.56");
    expect(formatCents(5)).toBe("$0.05");
    expect(formatCents(-250)).toBe("-$2.50");
  });
});
