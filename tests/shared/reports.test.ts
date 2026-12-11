import { describe, expect, it } from "vitest";
import { cleanReportText, defangLinks, REPORT_REASONS, validateReportInput } from "../../shared/reports";

describe("chat reports", () => {
  it("offers reasons for harassment and phishing, among others", () => {
    const ids = REPORT_REASONS.map((r) => r.id);
    expect(ids).toEqual(expect.arrayContaining(["harassment", "phishing", "impersonation", "threats", "spam", "other"]));
  });

  it("accepts a known reason with optional details", () => {
    expect(validateReportInput({ reason: "phishing", details: "  asked for my password  " })).toEqual({ ok: true, value: { reason: "phishing", details: "asked for my password" } });
    expect(validateReportInput({ reason: "spam" })).toEqual({ ok: true, value: { reason: "spam", details: "" } });
    expect(validateReportInput({ reason: "nope" }).ok).toBe(false);
    expect(validateReportInput({ reason: "other", details: "x".repeat(501) }).ok).toBe(false);
  });

  it("'something else' needs a few words of explanation", () => {
    expect(validateReportInput({ reason: "other" }).ok).toBe(false);
  });

  it("strips invisible and direction-flipping characters but keeps the words, markup included, as plain text", () => {
    // U+202E flips text direction, a trick to disguise links; zero-width spaces hide words from filters.
    const rlo = String.fromCharCode(0x202e), zwsp = String.fromCharCode(0x200b), bell = String.fromCharCode(7);
    expect(cleanReportText(`pay${rlo}us${zwsp} now${bell}`)).toBe("payus now");
    expect(cleanReportText("<img src=x onerror=alert(1)>")).toBe("<img src=x onerror=alert(1)>");
    expect(cleanReportText("a\n\n\n\n\nb\r\nc")).toBe("a\n\nb\nc");
  });

  it("defangs links so a reported phishing URL can't be clicked by accident", () => {
    expect(defangLinks("log in at https://webudgeting-login.example.com/x now")).toBe("log in at hxxps://webudgeting-login[.]example[.]com/x now");
    expect(defangLinks("see www.evil.example")).toBe("see www[.]evil[.]example");
    expect(defangLinks("javascript:alert(1)")).toBe("javascript[:]alert(1)");
  });
});
