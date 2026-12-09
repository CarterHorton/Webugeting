import { checkPassword, PASSWORD_MIN } from "../../../shared/password";

const RULES = [
  `At least ${PASSWORD_MIN} characters`,
  "A lowercase letter",
  "An uppercase letter",
  "A number",
  "A symbol",
];

/** Live feedback using the exact same rules the server enforces (shared/password.ts). */
export function PasswordChecklist({ password, username, email }: { password: string; username: string; email: string }) {
  const problems = checkPassword(password, { username, email });
  const extra = problems.filter((p) => !RULES.includes(p) && !p.startsWith("At most"));
  return (
    <ul className="checklist" aria-live="polite">
      {RULES.map((r) => {
        const met = password.length > 0 && !problems.includes(r);
        return (
          <li key={r} className={met ? "met" : ""}>
            <span aria-hidden="true">{met ? "✓" : "○"}</span> {r}
          </li>
        );
      })}
      {password.length > 0 &&
        extra.map((p) => (
          <li key={p} className="unmet">
            <span aria-hidden="true">✕</span> {p}
          </li>
        ))}
    </ul>
  );
}
