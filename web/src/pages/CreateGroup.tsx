import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { CHALLENGE_TYPES, CHALLENGE_TYPE_LABEL, CREATABLE_CHALLENGE_TYPES, type ChallengeType } from "../../../shared/challenge";
import { computeGroupEndDate, type DurationUnit } from "../../../shared/time";
import type { GroupSummary } from "../../../shared/types";
import { validateGroupInput } from "../../../shared/validation";
import { api, errorText } from "../api";
import { CHALLENGE_PITCH, CHALLENGE_RULES } from "../components/ChallengeRules";
import { localToday } from "../lib/stats";

const STEPS = ["Type", "Basics", "Rules", "Review"] as const;
const TITLES = ["Choose a challenge type", "The basics", "The rules", "Review"];

/** Start a challenge in four steps. All answers live here, so Back and Next never lose them. */
export function CreateGroup() {
  const navigate = useNavigate();
  const today = localToday();
  const [step, setStep] = useState(0);
  const [type, setType] = useState<ChallengeType | null>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [startDate, setStartDate] = useState(today);
  const [amount, setAmount] = useState(4);
  const [unit, setUnit] = useState<DurationUnit>("weeks");
  // Kept per type, so switching type and back keeps each type's answers.
  const [rulesByType, setRulesByType] = useState<Partial<Record<ChallengeType, unknown>>>({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const kind = type ? CHALLENGE_RULES[type] : undefined;
  const rules = type && kind ? (rulesByType[type] ?? kind.initial) : undefined;
  // Computed in the browser with the same rules the server uses.
  const end = computeGroupEndDate(startDate, { amount, unit });
  const body = { type, name, description, startDate, duration: { amount, unit }, ...(kind ? kind.body(rules) : {}) };

  function go(to: number) {
    setError("");
    setStep(to);
  }

  function next(e: FormEvent) {
    e.preventDefault();
    if (step === 0 && !kind) return setError("Choose a challenge type");
    if (step === 1) {
      // Only the basics here: the rules come next. Hustle has no required rules, so it checks just these fields.
      const v = validateGroupInput({ ...body, type: "hustle" }, today);
      if (!v.ok) return setError(v.error);
    }
    if (step === 2) {
      const ruleError = kind?.error?.(rules) ?? null;
      if (ruleError) return setError(ruleError);
      const v = validateGroupInput(body, today);
      if (!v.ok) return setError(v.error);
    }
    if (step < STEPS.length - 1) return go(step + 1);
    void create();
  }

  async function create() {
    setBusy(true);
    setError("");
    try {
      const g = await api<GroupSummary>("/groups", { body });
      navigate(`/groups/${g.id}?tab=members`);
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  }

  const last = step === STEPS.length - 1;
  return (
    <form className="card narrow stack" onSubmit={next} noValidate>
      <ol className="ob-progress steps-4" aria-label="Challenge setup progress">
        {STEPS.map((s, i) => {
          const state = i < step ? "done" : i === step ? "current" : "todo";
          return (
            <li key={s} className={state} aria-current={state === "current" ? "step" : undefined}>
              <span className="sr-only">{s}: {state === "done" ? "done" : state === "current" ? "current step" : "not yet"}</span>
            </li>
          );
        })}
      </ol>
      <p className="muted small">Step {step + 1} of {STEPS.length}</p>
      <h1>{TITLES[step]}</h1>

      {step === 0 && (
        <fieldset className="choices type-cards">
          <legend className="sr-only">Challenge type</legend>
          {CHALLENGE_TYPES.map((t) => {
            const available = CREATABLE_CHALLENGE_TYPES.includes(t) && CHALLENGE_RULES[t] !== undefined;
            return (
              <label key={t} className={`choice${type === t ? " on" : ""}`}>
                <input type="radio" className="sr-only" name="type" checked={type === t} disabled={!available} onChange={() => setType(t)} />
                <span className="type-title">{CHALLENGE_TYPE_LABEL[t]}</span>
                <span className="muted">{CHALLENGE_PITCH[t]}</span>
                {!available && <span className="badge">Coming soon</span>}
              </label>
            );
          })}
        </fieldset>
      )}

      {step === 1 && (
        <>
          <label>
            Challenge name
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} required placeholder="Winter Side-Hustle Showdown" />
          </label>
          <label>
            Description <span className="muted small">(optional)</span>
            <textarea value={description} onChange={(e) => setDescription(e.target.value)} maxLength={500} rows={3} />
          </label>
          <div className="row">
            <label>
              Starts
              <input type="date" value={startDate} min={today} onChange={(e) => setStartDate(e.target.value)} required />
            </label>
            <label>
              Lasts
              <input type="number" min={1} max={unit === "days" ? 731 : unit === "weeks" ? 104 : 24} value={amount} onChange={(e) => setAmount(Number(e.target.value))} />
            </label>
            <label>
              &nbsp;
              <select value={unit} onChange={(e) => setUnit(e.target.value as DurationUnit)} aria-label="Length unit">
                <option value="days">days</option>
                <option value="weeks">weeks</option>
                <option value="months">months</option>
              </select>
            </label>
          </div>
          <p className={end.ok ? "muted" : "error"}>
            {end.ok ? `Runs ${startDate} through the day before ${end.value}. Leaderboards publish Sundays at 09:00 UTC.` : end.error}
          </p>
        </>
      )}

      {step === 2 && type && kind && <kind.Panel rules={rules} onChange={(r: unknown) => setRulesByType({ ...rulesByType, [type]: r })} />}

      {step === 3 && type && kind && (
        <div className="stack">
          <p>
            <strong>{name.trim()}</strong> is a {CHALLENGE_TYPE_LABEL[type].toLowerCase()}
            {end.ok ? ` running ${startDate} through the day before ${end.value}.` : "."}
          </p>
          <p>{kind.summary(rules)}</p>
          <p className="muted small">After you create it, you'll get an invite link to send your friends.</p>
        </div>
      )}

      {error && <p className="error" role="alert">{error}</p>}
      <div className="ob-actions">
        {step > 0 ? (
          <button type="button" className="secondary" onClick={() => go(step - 1)} disabled={busy}>
            Back
          </button>
        ) : (
          <span />
        )}
        <button type="submit" disabled={busy || (step === 0 && !kind) || (step === 1 && !end.ok)}>
          {last ? (busy ? "Creating…" : "Create challenge") : "Next"}
        </button>
      </div>
    </form>
  );
}
