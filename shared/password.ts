/**
 * Strong password policy (chosen default - see QUESTIONS.md, easy to tune).
 * Based on NIST SP 800-63B (length matters most) plus character-class rules,
 * because the product brief asked for "strong" passwords.
 */
export const PASSWORD_MIN = 12;
export const PASSWORD_MAX = 128;

const COMMON = new Set([
  "password1234", "password123!", "password1234!", "123456789012", "qwertyuiop12",
  "iloveyou1234", "letmein12345", "welcome12345", "changeme1234", "passw0rd1234",
  "p@ssw0rd1234", "p@ssword1234", "welcome1234!", "qwerty123456!",
]);

export interface PasswordContext {
  username?: string;
  email?: string;
}

/** Returns the list of unmet rules; an empty list means the password is acceptable. */
export function checkPassword(password: string, ctx: PasswordContext = {}): string[] {
  const problems: string[] = [];
  if (password.length < PASSWORD_MIN) problems.push(`At least ${PASSWORD_MIN} characters`);
  if (password.length > PASSWORD_MAX) problems.push(`At most ${PASSWORD_MAX} characters`);
  if (!/[a-z]/.test(password)) problems.push("A lowercase letter");
  if (!/[A-Z]/.test(password)) problems.push("An uppercase letter");
  if (!/[0-9]/.test(password)) problems.push("A number");
  if (!/[^A-Za-z0-9]/.test(password)) problems.push("A symbol");
  if (/(.)\1\1\1/.test(password)) problems.push("No character repeated 4+ times in a row");

  const lower = password.toLowerCase();
  if (COMMON.has(lower)) problems.push("Not a commonly used password");
  const username = ctx.username?.replace(/^@/, "").toLowerCase();
  if (username && username.length >= 3 && lower.includes(username)) {
    problems.push("Must not contain your username");
  }
  const local = ctx.email?.split("@")[0]?.toLowerCase();
  if (local && local.length >= 3 && lower.includes(local)) {
    problems.push("Must not contain your email name");
  }
  return problems;
}

export function isStrongPassword(password: string, ctx?: PasswordContext): boolean {
  return checkPassword(password, ctx).length === 0;
}
