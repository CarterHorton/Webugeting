import { err, ok, type Result } from "./result";

/** What a challenge ranks by. Chosen at creation; never changes. */
export type ChallengeType = "hustle" | "budget";

export const CHALLENGE_TYPES: readonly ChallengeType[] = ["hustle", "budget"];

/**
 * Types that can be created right now. The Worker refuses the rest (through
 * `validateGroupInput`) and the create flow shows them as "Coming soon".
 * Budget challenges join this list once their rules exist (docs/BUDGET_CHALLENGE.md, build step 5).
 */
export const CREATABLE_CHALLENGE_TYPES: readonly ChallengeType[] = ["hustle"];

export const CHALLENGE_TYPE_LABEL: Record<ChallengeType, string> = {
  hustle: "Hustle challenge",
  budget: "Budget challenge",
};

/** Groups stored before types existed have no type: they are hustle challenges. */
export function challengeTypeOf(stored: { type?: ChallengeType }): ChallengeType {
  return stored.type ?? "hustle";
}

/** A requested type for a new challenge. Missing means hustle (older clients send none). */
export function parseNewChallengeType(raw: unknown): Result<ChallengeType> {
  if (raw === undefined) return ok("hustle");
  if (!CHALLENGE_TYPES.includes(raw as ChallengeType)) return err("Choose a challenge type");
  const type = raw as ChallengeType;
  if (!CREATABLE_CHALLENGE_TYPES.includes(type)) return err(`${CHALLENGE_TYPE_LABEL[type]}s are coming soon`);
  return ok(type);
}
