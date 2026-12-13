import { err, ok, type Result } from "./result";
import { DISPLAY_NAME_MAX } from "./validation";

/**
 * Names that make someone look like they run CachedOut ("admin", "Support", "4dm1n") are
 * refused for new usernames and display names, so nobody can pose as staff to phish or
 * extort people. Built like common reserved-name lists (GitHub, cPanel, Discourse), with
 * normalization for lookalike spellings. Existing accounts keep their names; only new
 * names and changes are checked.
 */

/** Refused anywhere in the name, once spaces, underscores and lookalikes are removed. */
const ANYWHERE = [
  "admin", "moderator", "moderation", "sysop", "superuser", "webmaster", "hostmaster", "postmaster",
  "support", "helpdesk", "servicedesk", "customerservice", "customercare", "official", "security",
  "trustandsafety", "trustsafety", "safetyteam", "verified", "noreply", "donotreply", "founder",
  "webudgeting", "webudget", "cachedout", "staffteam", "staffmember", "modteam", "theowner", "siteowner", "appowner",
];

/** Refused as a whole word (between underscores, spaces or the ends): too common inside ordinary words. */
const WHOLE_WORD = ["root", "mod", "mods", "staff", "owner", "help", "info", "system", "sys", "ceo", "cto", "billing", "abuse", "operator"];

/** Words that contain a blocked term but are fine. */
const ALLOWED_WORDS = ["badminton"];

/** Fake verification badges and similar marks aren't allowed in display names. */
const BADGE_RE = /[✓✔☑✅\u{1F5F8}®™]/u;

const CONFUSABLES: Record<string, string> = {
  // Cyrillic and Greek letters that look Latin
  а: "a", е: "e", о: "o", р: "p", с: "c", у: "y", х: "x", і: "i", ј: "j", ѕ: "s", ԁ: "d", к: "k", м: "m", т: "t", в: "b", н: "h",
  α: "a", ο: "o", ρ: "p", τ: "t", κ: "k", ι: "i", ν: "v", ε: "e",
  // leetspeak
  "0": "o", "3": "e", "4": "a", "5": "s", "7": "t", "8": "b", "9": "g", "@": "a", $: "s", "!": "i", "|": "l", "+": "t",
};

/** Lowercase, accents off, lookalikes mapped. "1" is ambiguous (i or l), so both readings are returned. */
function readings(raw: string): string[] {
  const base = raw.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
  const mapped = [...base].map((ch) => CONFUSABLES[ch] ?? ch).join("");
  return [mapped.replace(/1/g, "i"), mapped.replace(/1/g, "l")];
}

/** "aaddmmiinn" reads as "admin". */
const squeeze = (s: string) => s.replace(/(.)\1+/g, "$1");

export function looksLikeStaff(raw: string): boolean {
  for (const text of readings(raw)) {
    const words = text.split(/[^a-z]+/).filter(Boolean);
    const kept = words.filter((w) => !ALLOWED_WORDS.includes(w));
    if (kept.some((w) => WHOLE_WORD.includes(w) || WHOLE_WORD.includes(squeeze(w)))) return true;
    const compact = kept.join("");
    for (const c of [compact, squeeze(compact)]) {
      if (ANYWHERE.some((t) => c.includes(t) || c.includes(squeeze(t)))) return true;
    }
  }
  return false;
}

export const STAFF_NAME_ERROR = "Names that look like CachedOut staff (like \"admin\" or \"support\") aren't allowed, so nobody can pretend to be in charge";

export function validateDisplayName(raw: unknown): Result<string> {
  if (typeof raw !== "string") return err("Invalid display name");
  const v = raw.trim().replace(/\s+/g, " ");
  if (v.length > DISPLAY_NAME_MAX) return err(`Display name is limited to ${DISPLAY_NAME_MAX} characters`);
  if (BADGE_RE.test(v)) return err("Display names can't include check marks or trademark symbols");
  if (v && looksLikeStaff(v)) return err(STAFF_NAME_ERROR);
  return ok(v);
}
