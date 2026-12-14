import type { ReactNode } from "react";
import type { ChallengeType } from "../../../shared/challenge";

/**
 * Everything the create flow needs to know about one challenge type's rules.
 * To add a type's rules step, add an entry to CHALLENGE_RULES (and the type to
 * CREATABLE_CHALLENGE_TYPES in shared/challenge.ts); CreateGroup needs no changes.
 */
export interface ChallengeRules<R> {
  /** Answers before the owner touches anything. */
  initial: R;
  /** The Rules step's controls. */
  Panel: (p: { rules: R; onChange: (rules: R) => void }) => ReactNode;
  /** One plain sentence for the Review step, e.g. "Everyone gets $300/month for non-essentials; ranked by % left." */
  summary: (rules: R) => string;
  /** The fields these rules add to POST /api/groups. */
  body: (rules: R) => Record<string, unknown>;
}

/** One line under each card on the Type step. */
export const CHALLENGE_PITCH: Record<ChallengeType, string> = {
  hustle: "Rank by money earned from side hustles.",
  budget: "Rank by how much of a spending budget you didn't spend.",
};

interface HustleRules {
  trackExpenses: boolean;
}

const hustle: ChallengeRules<HustleRules> = {
  initial: { trackExpenses: false },
  Panel: ({ rules, onChange }) => (
    <label className="check">
      <input type="checkbox" checked={rules.trackExpenses} onChange={(e) => onChange({ trackExpenses: e.target.checked })} />
      <span>
        Track expenses and rank by profit
        <span className="hint"> Members also log what they spent (supplies, gas, fees). The leaderboard ranks earned minus spent. Can be changed until the first entry is logged.</span>
      </span>
    </label>
  ),
  summary: (r) =>
    r.trackExpenses
      ? "Everyone logs what they earn and spend on side hustles; ranked by profit (earned − spent)."
      : "Everyone logs what they earn from side hustles; ranked by money earned.",
  body: (r) => ({ trackExpenses: r.trackExpenses }),
};

/** Rules per type. A type without an entry can't be created from the UI yet. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- each entry is typed by its own rules shape
export const CHALLENGE_RULES: Partial<Record<ChallengeType, ChallengeRules<any>>> = { hustle };
