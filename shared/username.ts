import { looksLikeStaff, STAFF_NAME_ERROR } from "./impersonation";
import { err, ok, type Result } from "./result";

export const USERNAME_MIN = 3;
export const USERNAME_MAX = 20;

const RESERVED = new Set([
  "admin", "administrator", "api", "app", "root", "support", "help", "system",
  "me", "settings", "login", "logout", "register", "signup", "auth", "group",
  "groups", "global", "leaderboard", "moderator", "mod", "staff", "null", "undefined",
]);

/** Canonical (storage/lookup) form: no leading "@", lowercase. Uniqueness is case-insensitive. */
export function normalizeUsername(raw: string): string {
  return raw.trim().replace(/^@/, "").toLowerCase();
}

export function displayUsername(username: string): string {
  return `@${normalizeUsername(username)}`;
}

export function validateUsername(raw: string): Result<string> {
  const name = normalizeUsername(raw);
  if (name.length < USERNAME_MIN || name.length > USERNAME_MAX) {
    return err(`Username must be ${USERNAME_MIN}-${USERNAME_MAX} characters`);
  }
  if (!/^[a-z][a-z0-9_]*$/.test(name)) {
    return err("Username must start with a letter and use only letters, numbers and underscores");
  }
  if (name.includes("__") || name.endsWith("_")) {
    return err("Username cannot contain double underscores or end with an underscore");
  }
  if (RESERVED.has(name)) return err("That username is reserved");
  return ok(name);
}

/** For a name being taken (sign-up, Google sign-up): the format rules plus no staff lookalikes. */
export function validateNewUsername(raw: string): Result<string> {
  const v = validateUsername(raw);
  if (!v.ok) return v;
  if (looksLikeStaff(v.value)) return err(STAFF_NAME_ERROR);
  return v;
}
