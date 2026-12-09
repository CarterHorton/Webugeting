import { describe, expect, it } from "vitest";
import { validateEmail } from "../../shared/email";
import { checkPassword, isStrongPassword } from "../../shared/password";
import { displayUsername, normalizeUsername, validateUsername } from "../../shared/username";

describe("usernames", () => {
  it("normalizes @ prefix and case so uniqueness is case-insensitive", () => {
    expect(normalizeUsername("@HustleKing")).toBe("hustleking");
    expect(displayUsername("HustleKing")).toBe("@hustleking");
  });

  it.each(["ab", "a".repeat(21), "1abc", "ab-cd", "ab cd", "admin", "@me", "ab__cd", "abc_"])(
    "rejects %s",
    (name) => expect(validateUsername(name).ok).toBe(false),
  );

  it.each(["carter", "@Carter_H", "side_hustle_99"])("accepts %s", (name) => {
    expect(validateUsername(name).ok).toBe(true);
  });
});

describe("emails", () => {
  it("normalizes and validates", () => {
    expect(validateEmail("  Bob@Example.COM ")).toEqual({ ok: true, value: "bob@example.com" });
    expect(validateEmail("bob@example").ok).toBe(false);
    expect(validateEmail("no spaces@x.com").ok).toBe(false);
  });
});

describe("password policy", () => {
  it("accepts a strong password", () => {
    expect(isStrongPassword("Tr4il-Mix-Sunrise")).toBe(true);
  });

  it("lists each unmet rule", () => {
    const problems = checkPassword("short");
    expect(problems).toContain("At least 12 characters");
    expect(problems).toContain("An uppercase letter");
    expect(problems).toContain("A number");
    expect(problems).toContain("A symbol");
  });

  it("rejects common passwords regardless of case", () => {
    expect(checkPassword("P@ssw0rd1234")).toContain("Not a commonly used password");
  });

  it("rejects passwords containing the username or email name", () => {
    expect(checkPassword("Carter!2026xyz", { username: "@carter" })).toContain("Must not contain your username");
    expect(checkPassword("Bobby!2026xyzQ", { email: "bobby@example.com" })).toContain("Must not contain your email name");
  });

  it("rejects long runs of one character", () => {
    expect(checkPassword("Aaaaa1!xyzqwe")).toContain("No character repeated 4+ times in a row");
  });
});
