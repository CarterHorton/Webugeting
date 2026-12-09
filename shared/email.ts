import { err, ok, type Result } from "./result";

export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

/** Deliberately simple: real verification happens by sending mail, not by regex. */
export function validateEmail(raw: string): Result<string> {
  const email = normalizeEmail(raw);
  if (email.length > 254) return err("Email is too long");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return err("Enter a valid email address");
  return ok(email);
}
