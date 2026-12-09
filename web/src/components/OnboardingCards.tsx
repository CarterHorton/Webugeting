import { useState } from "react";
import { Link } from "react-router-dom";
import { formatCents } from "../../../shared/money";
import { ONBOARDING_STEPS } from "../../../shared/onboarding";
import type { Me, OnboardingView } from "../../../shared/types";

const dismissKey = (userId: string) => `wb-personalize-dismissed:${userId}`;

/**
 * Accounts from before onboarding, or that left it halfway, get an invitation instead of being
 * pushed into the flow (QUESTIONS.md A15). Dismissing it is remembered on this device.
 */
export function PersonalizeCard({ me, view }: { me: Me; view: OnboardingView | null }) {
  const [dismissed, setDismissed] = useState(() => {
    try {
      return localStorage.getItem(dismissKey(me.userId)) === "1";
    } catch {
      return false;
    }
  });
  const status = me.onboarding.status;
  if (dismissed || (status !== "legacy" && status !== "in-progress")) return null;
  const done = view ? view.progress.completed.length + view.progress.skipped.length : 0;
  function dismiss() {
    try {
      localStorage.setItem(dismissKey(me.userId), "1");
    } catch {
      // Not remembered; the card just comes back next visit.
    }
    setDismissed(true);
  }
  return (
    <section className="card tint personalize" aria-labelledby="personalize-title">
      <div className="grow">
        <h2 id="personalize-title">{status === "in-progress" ? "Finish setting up" : "Personalize WeBudgeting"}</h2>
        <p className="small">
          {status === "in-progress"
            ? `${done} of ${ONBOARDING_STEPS.length} steps done. Pick up where you left off.`
            : "Tell us your skills and interests for hustle ideas, set a weekly goal, and choose your look and privacy. About two minutes; skip anything."}
        </p>
      </div>
      <div className="row">
        <button type="button" className="ghost" onClick={dismiss}>
          Not now
        </button>
        <Link className="button" to="/welcome">
          {status === "in-progress" ? "Continue" : "Start"}
        </Link>
      </div>
    </section>
  );
}

/** The weekly goal from onboarding as the kit's goal ring (component 08). */
export function WeeklyGoal({ goalCents, weekCents }: { goalCents: number; weekCents: number }) {
  const pct = Math.min(100, Math.round((weekCents / goalCents) * 100));
  const circumference = 2 * Math.PI * 42;
  return (
    <div className="stat goal">
      <svg width="64" height="64" viewBox="0 0 100 100" role="img" aria-label={`${pct}% of your weekly goal`}>
        <circle className="goal-ring-track" cx="50" cy="50" r="42" fill="none" strokeWidth="10" />
        <circle
          className="goal-ring-fill"
          cx="50"
          cy="50"
          r="42"
          fill="none"
          strokeWidth="10"
          strokeDasharray={`${(pct / 100) * circumference} ${circumference}`}
          transform="rotate(-90 50 50)"
        />
        <text className="goal-ring-text" x="50" y="57" textAnchor="middle" fontSize="20">
          {pct}%
        </text>
      </svg>
      <div>
        <span className="stat-label">Weekly goal</span>
        <div className="mono">
          {formatCents(weekCents)} / {formatCents(goalCents)}
        </div>
        <Link className="small" to="/welcome">
          Change
        </Link>
      </div>
    </div>
  );
}
