import { err, ok, type Result } from "./result";

/**
 * Reporting a chat message to the moderators. The reported text is stored and shown exactly as
 * written (moderators need the real wording and links), so safety comes from treating it as
 * plain text everywhere: React renders it as text, and emails escape it and defang links.
 * Invisible and direction-flipping characters are removed on the way in, because they're used
 * to disguise phishing links and to hide words.
 */
export const REPORT_REASONS = [
  { id: "harassment", label: "Harassment or bullying" },
  { id: "phishing", label: "Phishing or a scam", hint: "Asking for passwords, codes, money, or to click a link" },
  { id: "impersonation", label: "Pretending to be staff or someone else" },
  { id: "threats", label: "Threats or hate" },
  { id: "spam", label: "Spam" },
  { id: "other", label: "Something else" },
] as const;
export type ReportReason = (typeof REPORT_REASONS)[number]["id"];

export const REPORT_DETAILS_MAX = 500;
const OTHER_MIN = 5;

export function reportReasonLabel(id: ReportReason): string {
  return REPORT_REASONS.find((r) => r.id === id)?.label ?? id;
}

/** Control characters (except newline and tab), zero-width characters and bidirectional overrides. */
const INVISIBLE_RANGES: [number, number][] = [
  [0x00, 0x08], [0x0b, 0x0c], [0x0e, 0x1f], [0x7f, 0x7f], // control characters
  [0xad, 0xad], [0x200b, 0x200d], [0x2060, 0x2064], [0xfeff, 0xfeff], // soft hyphen, zero-width
  [0x061c, 0x061c], [0x200e, 0x200f], [0x202a, 0x202e], [0x2066, 0x2069], // direction marks and overrides
];
const hex = (n: number) => `\\u${n.toString(16).padStart(4, "0")}`;
const INVISIBLE = new RegExp(`[${INVISIBLE_RANGES.map(([a, b]) => (a === b ? hex(a) : `${hex(a)}-${hex(b)}`)).join("")}]`, "g");

export function cleanReportText(raw: string): string {
  return raw
    .replace(/\r\n?/g, "\n")
    .replace(INVISIBLE, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Security-report style "defanging": hxxps://evil[.]example can be read and copied but isn't
 * turned into a link by email clients, so nobody opens a phishing page by accident.
 */
export function defangLinks(text: string): string {
  return text
    .replace(/\b(javascript|vbscript|data):/gi, "$1[:]")
    .replace(/\bhttp(s?):\/\//gi, "hxxp$1://")
    .replace(/\b(hxxps?:\/\/|www\.)([^\s/]+)/gi, (_m, scheme: string, host: string) => `${scheme.replace(".", "[.]")}${host.replace(/\./g, "[.]")}`);
}

export function validateReportInput(body: unknown): Result<{ reason: ReportReason; details: string }> {
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const reason = REPORT_REASONS.find((r) => r.id === b.reason)?.id;
  if (!reason) return err("Pick a reason for the report");
  const details = typeof b.details === "string" ? cleanReportText(b.details) : "";
  if (details.length > REPORT_DETAILS_MAX) return err(`Keep the details under ${REPORT_DETAILS_MAX} characters`);
  if (reason === "other" && details.length < OTHER_MIN) return err("Tell us a little about what's wrong");
  return ok({ reason, details });
}
