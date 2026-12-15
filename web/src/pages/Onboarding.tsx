import { useEffect, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ACCENTS, DENSITIES, THEMES, type Appearance } from "../../../shared/appearance";
import { DEFAULT_CATEGORIES } from "../../../shared/categories";
import { formatCents } from "../../../shared/money";
import {
  HOURS_BANDS,
  MAX_CUSTOM_SKILLS,
  MAX_SKILLS,
  MOTIVATIONS,
  ONBOARDING_STEPS,
  PRIVACY_PRESETS,
  SKILL_GROUPS,
  SKILLS,
  privacyForPreset,
  type HustleProfile,
  type OnboardingStep,
} from "../../../shared/onboarding";
import { EVERYONE, NOBODY, PROFILE_ITEMS, type PrivacySettings } from "../../../shared/privacy";
import type { OnboardingView } from "../../../shared/types";
import { api, ApiError } from "../api";
import { useAuth } from "../auth";
import { Mark } from "../components/Logo";
import { useLogSheet } from "../components/LogSheet";
import { applyAppearance } from "../lib/appearance";
import { PRIVACY_LABELS } from "../lib/privacyLabels";

/**
 * The welcome flow: six short, skippable steps (design: docs/ONBOARDING.md). Every answer is
 * saved as you go, so leaving halfway and coming back picks up where you were.
 */

const STEP_NAMES: Record<OnboardingStep, string> = {
  motivation: "Why you're here",
  skills: "Skills",
  interests: "Interests",
  suggestions: "Ideas for you",
  appearance: "Look",
  privacy: "Privacy",
};

const categoryLabel = (id: string) => DEFAULT_CATEGORIES.find((c) => c.id === id)?.label ?? id;

export function Onboarding() {
  const { me, refresh } = useAuth();
  const navigate = useNavigate();
  const logSheet = useLogSheet();
  const [view, setView] = useState<OnboardingView | null>(null);
  const [step, setStep] = useState<OnboardingStep | "done">("motivation");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [dir, setDir] = useState<"fwd" | "back">("fwd");
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    api<OnboardingView>("/me/onboarding")
      .then((v) => {
        setView(v);
        setStep(v.status === "done" ? "motivation" : (v.nextStep ?? "motivation"));
      })
      .catch((e) => setError(e instanceof ApiError ? e.message : "Couldn't load your setup. Try again."));
  }, []);

  // Outside the Look step, the page shows the saved look (so backing out of a preview undoes it).
  useEffect(() => {
    if (view && step !== "appearance") applyAppearance(view.appearance);
  }, [view, step]);
  useEffect(() => () => void (view && applyAppearance(view.appearance)), [view]);

  // Move focus to the new step's heading so screen readers announce it.
  useEffect(() => heading.current?.focus(), [step]);

  if (!view) return <p className={error ? "error" : "muted"}>{error || "Loading…"}</p>;

  const index = step === "done" ? ONBOARDING_STEPS.length : ONBOARDING_STEPS.indexOf(step);
  const go = (i: number, d: "fwd" | "back" = "fwd") => {
    setError("");
    setDir(d);
    setStep(ONBOARDING_STEPS[i] ?? "done");
  };

  async function run(action: () => Promise<OnboardingView>, then: () => Promise<void> | void) {
    setBusy(true);
    setError("");
    try {
      setView(await action());
      await then();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Something went wrong. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const finish = () =>
    run(
      () => api<OnboardingView>("/me/onboarding/finish", { body: {} }),
      async () => {
        await refresh();
        setStep("done");
      },
    );
  const advance = () => (index + 1 < ONBOARDING_STEPS.length ? go(index + 1) : finish());
  const save = (s: OnboardingStep, body: unknown) => run(() => api<OnboardingView>(`/me/onboarding/${s}`, { method: "PUT", body }), advance);
  const skip = (s: OnboardingStep) => run(() => api<OnboardingView>(`/me/onboarding/${s}/skip`, { body: {} }), advance);

  if (step === "done") {
    const top = view.suggestions[0];
    return (
      <div className="onboarding">
        <section className="card ob-card ob-done">
          <Mark size={44} />
          <ol className="ob-boot" aria-hidden="true">
            <li style={vars({ "--i": 0 })}>&gt; saving profile ....... <span className="ok">ok</span></li>
            <li style={vars({ "--i": 1 })}>&gt; applying your look .... <span className="ok">ok</span></li>
            <li style={vars({ "--i": 2 })}>&gt; picking first hustle .. <span className="ok">ok</span></li>
          </ol>
          <p className="mono glow small rise" style={vars({ "--d": "1100ms" })}>~/welcome --done</p>
          <h1 tabIndex={-1} ref={heading} className="rise" style={vars({ "--d": "1200ms" })}>You're all set{me ? `, @${me.username}` : ""}.</h1>
          <p className="muted rise" style={vars({ "--d": "1300ms" })}>
            {top ? <>Your best bet to start: <strong>{categoryLabel(top.categoryId)}</strong>. </> : null}
            {view.profile.weeklyGoalCents ? <>Your weekly goal is <span className="mono">{formatCents(view.profile.weeklyGoalCents)}</span>. </> : null}
            You can change any of this in Settings.
          </p>
          <div className="row rise" style={vars({ "--d": "1400ms" })}>
            <button
              type="button"
              onClick={() => {
                navigate("/dashboard");
                logSheet.open("earnings");
              }}
            >
              Log your first earnings
            </button>
            <Link className="button secondary" to="/groups/new">Start a challenge</Link>
          </div>
        </section>
      </div>
    );
  }

  const props: StepProps = { view, busy, onSave: (body) => save(step, body), onSkip: () => skip(step), onBack: index > 0 ? () => go(index - 1, "back") : undefined, error, heading, dir };
  const prompt = `~/welcome --step ${index + 1}/${ONBOARDING_STEPS.length}`;

  return (
    <div className="onboarding">
      <div className="ob-head">
        <span className="ob-prompt mono faint small">
          {/* The key restarts the typing animation on every step. */}
          <span key={step} className="typed" style={vars({ "--n": prompt.length })}>
            {prompt}
          </span>
          <span className="cursor" aria-hidden="true" />
        </span>
        <button type="button" className="ghost small" onClick={finish} disabled={busy}>
          Skip setup
        </button>
      </div>
      <ol className="ob-progress" aria-label="Setup progress">
        {ONBOARDING_STEPS.map((s, i) => {
          const state = i < index ? "done" : i === index ? "current" : "todo";
          return (
            <li key={s} className={state} aria-current={state === "current" ? "step" : undefined}>
              <span className="sr-only">
                {STEP_NAMES[s]}: {state === "done" ? "done" : state === "current" ? "current step" : "not yet"}
              </span>
            </li>
          );
        })}
      </ol>
      {step === "motivation" && <MotivationStep {...props} />}
      {step === "skills" && <SkillsStep {...props} />}
      {step === "interests" && <InterestsStep {...props} />}
      {step === "suggestions" && <SuggestionsStep {...props} />}
      {step === "appearance" && <AppearanceStep {...props} />}
      {step === "privacy" && <PrivacyStep {...props} />}
    </div>
  );
}

interface StepProps {
  view: OnboardingView;
  busy: boolean;
  error: string;
  onSave: (body: unknown) => Promise<void>;
  onSkip: () => Promise<void>;
  onBack?: () => void;
  heading: React.RefObject<HTMLHeadingElement | null>;
  /** Which way the last move went, so the card slides in from the matching side. */
  dir: "fwd" | "back";
}

/** Inline CSS custom properties (--i, --n, --d) for the kit's staggered animations. */
const vars = (v: Record<string, string | number>) => v as CSSProperties;

function StepCard(p: StepProps & { title: string; intro: ReactNode; canSave?: boolean; saveLabel?: string; body: () => unknown; children: ReactNode }) {
  function submit(e: FormEvent) {
    e.preventDefault();
    void p.onSave(p.body());
  }
  return (
    <form className="card ob-card" data-dir={p.dir} onSubmit={submit} noValidate>
      <h1 tabIndex={-1} ref={p.heading}>{p.title}</h1>
      <p className="muted ob-intro">{p.intro}</p>
      {p.children}
      {p.error && <p className="error" role="alert">{p.error}</p>}
      <div className="ob-actions">
        {p.onBack ? (
          <button type="button" className="secondary" onClick={p.onBack} disabled={p.busy}>
            Back
          </button>
        ) : (
          <span />
        )}
        <div className="row">
          <button type="button" className="ghost" onClick={() => void p.onSkip()} disabled={p.busy}>
            Skip
          </button>
          <button type="submit" disabled={p.busy || p.canSave === false}>
            {p.busy ? "Saving…" : (p.saveLabel ?? "Continue")}
          </button>
        </div>
      </div>
    </form>
  );
}

/** A visually-hidden radio inside a selectable card or segment; the label is the click target. */
function Choice(props: { name: string; checked: boolean; onChange: () => void; className?: string; style?: CSSProperties; children: ReactNode }) {
  return (
    <label className={`${props.className ?? "choice"}${props.checked ? " on" : ""}`} style={props.style}>
      <input type="radio" className="sr-only" name={props.name} checked={props.checked} onChange={props.onChange} />
      {props.children}
    </label>
  );
}

function Chip(props: { on: boolean; disabled?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" className={`chip${props.on ? " on" : ""}`} aria-pressed={props.on} disabled={props.disabled} onClick={props.onClick}>
      {props.on && <span className="tick" aria-hidden="true">✓ </span>}
      {props.children}
    </button>
  );
}

function MotivationStep(p: StepProps) {
  const [motivation, setMotivation] = useState(p.view.profile.motivation);
  return (
    <StepCard {...p} title="What brings you to CachedOut?" intro="Pick the one that fits best. It shapes what we suggest." canSave={motivation !== null} body={() => ({ motivation })}>
      <fieldset className="choices">
        <legend className="sr-only">What brings you here</legend>
        {MOTIVATIONS.map((m, i) => (
          <Choice key={m.id} name="motivation" style={vars({ "--i": i })} checked={motivation === m.id} onChange={() => setMotivation(m.id)}>
            {m.label}
          </Choice>
        ))}
      </fieldset>
    </StepCard>
  );
}

function SkillsStep(p: StepProps) {
  const [skills, setSkills] = useState<string[]>(p.view.profile.skills);
  const [custom, setCustom] = useState<string[]>(p.view.profile.customSkills);
  const [draft, setDraft] = useState("");
  const full = skills.length >= MAX_SKILLS;
  const toggle = (id: string) => setSkills(skills.includes(id) ? skills.filter((s) => s !== id) : [...skills, id]);
  function addCustom() {
    const v = draft.trim().replace(/\s+/g, " ");
    if (!v || custom.length >= MAX_CUSTOM_SKILLS) return;
    if (!custom.some((c) => c.toLowerCase() === v.toLowerCase())) setCustom([...custom, v]);
    setDraft("");
  }
  return (
    <StepCard {...p} title="What are you good at?" intro={`Pick up to ${MAX_SKILLS}. Everyday skills count: plenty of hustles start with "I'm good at fixing things."`} body={() => ({ skills, customSkills: custom })}>
      <p className="mono faint small" aria-live="polite">
        {skills.length} / {MAX_SKILLS} picked
      </p>
      {SKILL_GROUPS.map((g) => (
        <fieldset key={g} className="chip-group">
          <legend>{g}</legend>
          <div className="chips">
            {SKILLS.filter((s) => s.group === g).map((s) => (
              <Chip key={s.id} on={skills.includes(s.id)} disabled={full && !skills.includes(s.id)} onClick={() => toggle(s.id)}>
                {s.label}
              </Chip>
            ))}
          </div>
        </fieldset>
      ))}
      <fieldset className="chip-group">
        <legend>Something else?</legend>
        {custom.length > 0 && (
          <div className="chips">
            {custom.map((c) => (
              <button type="button" key={c} className="chip on" onClick={() => setCustom(custom.filter((x) => x !== c))} aria-label={`Remove ${c}`}>
                {c} ×
              </button>
            ))}
          </div>
        )}
        <div className="row">
          <label className="grow">
            <span className="sr-only">Add your own skill</span>
            <input
              value={draft}
              maxLength={30}
              placeholder={custom.length >= MAX_CUSTOM_SKILLS ? `Up to ${MAX_CUSTOM_SKILLS} of your own` : "e.g. Calligraphy"}
              disabled={custom.length >= MAX_CUSTOM_SKILLS}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  addCustom();
                }
              }}
            />
          </label>
          <button type="button" className="secondary" onClick={addCustom} disabled={!draft.trim() || custom.length >= MAX_CUSTOM_SKILLS}>
            Add
          </button>
        </div>
      </fieldset>
    </StepCard>
  );
}

function InterestsStep(p: StepProps) {
  const pr: HustleProfile = p.view.profile;
  const [interests, setInterests] = useState<string[]>(pr.interests);
  const [hours, setHours] = useState(pr.hoursPerWeek);
  const [goal, setGoal] = useState(pr.weeklyGoalCents ? (pr.weeklyGoalCents / 100).toFixed(2) : "");
  const goalCents = goal.trim() === "" ? null : Math.round(Number(goal) * 100);
  const goalOk = goalCents === null || (Number.isFinite(goalCents) && goalCents > 0);
  const toggle = (id: string) => setInterests(interests.includes(id) ? interests.filter((s) => s !== id) : [...interests, id]);
  return (
    <StepCard
      {...p}
      title="What would you like to try?"
      intro="Pick any that sound interesting, even if you've never done them."
      canSave={goalOk}
      body={() => ({ interests, hoursPerWeek: hours, weeklyGoalCents: goalCents })}
    >
      <div className="chips">
        {DEFAULT_CATEGORIES.filter((c) => c.id !== "other").map((c) => (
          <Chip key={c.id} on={interests.includes(c.id)} onClick={() => toggle(c.id)}>
            {c.label}
          </Chip>
        ))}
      </div>
      <fieldset className="segmented-field">
        <legend>Time you could spend each week</legend>
        <div className="segmented">
          {HOURS_BANDS.map((h) => (
            <Choice key={h.id} name="hours" className="segment" checked={hours === h.id} onChange={() => setHours(h.id)}>
              {h.label}
            </Choice>
          ))}
        </div>
      </fieldset>
      <label>
        Weekly earnings goal <span className="hint">optional. We'll track it on your dashboard.</span>
        <span className="amount">
          <span aria-hidden="true">$</span>
          <input inputMode="decimal" value={goal} placeholder="150" onChange={(e) => setGoal(e.target.value.replace(/[^0-9.]/g, ""))} aria-invalid={!goalOk} />
        </span>
      </label>
      {!goalOk && <p className="hint error">Enter an amount like 150 or 75.50, or leave it empty.</p>}
    </StepCard>
  );
}

function SuggestionsStep(p: StepProps) {
  return (
    <StepCard {...p} title="Ideas picked for you" intro="Based on your answers. These are starting points, not rules; you can log any kind of hustle." body={() => ({})}>
      <ol className="suggestions">
        {p.view.suggestions.map((s, i) => (
          <li key={s.categoryId} className={i === 0 ? "card tint" : "card"} style={vars({ "--i": i })}>
            <span className="mono small faint">#{i + 1}</span>
            <strong>{categoryLabel(s.categoryId)}</strong>
            <ul>
              {s.reasons.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          </li>
        ))}
      </ol>
    </StepCard>
  );
}

const THEME_LABELS: Record<Appearance["theme"], string> = { system: "Match device", light: "Light", dark: "Dark" };
const ACCENT_LABELS: Record<Appearance["accent"], string> = { blue: "Sea", teal: "Teal", green: "Green", purple: "Purple", orange: "Orange", pink: "Pink" };

function AppearanceStep(p: StepProps) {
  const [a, setA] = useState<Appearance>(p.view.appearance);
  const set = (patch: Partial<Appearance>) => {
    const next = { ...a, ...patch };
    setA(next);
    applyAppearance(next, false); // live preview; saved only on Continue
  };
  return (
    <StepCard {...p} title="Make it yours" intro="See it change as you pick. This follows your account to every device." body={() => a}>
      <fieldset className="segmented-field">
        <legend>Theme</legend>
        <div className="segmented">
          {THEMES.map((t) => (
            <Choice key={t} name="theme" className="segment" checked={a.theme === t} onChange={() => set({ theme: t })}>
              {THEME_LABELS[t]}
            </Choice>
          ))}
        </div>
      </fieldset>
      <fieldset className="segmented-field">
        <legend>Accent color</legend>
        <div className="swatches">
          {ACCENTS.map((c) => (
            <Choice key={c} name="accent" className="swatch" checked={a.accent === c} onChange={() => set({ accent: c })}>
              <span className="dot" data-swatch={c} aria-hidden="true" />
              {ACCENT_LABELS[c]}
            </Choice>
          ))}
        </div>
      </fieldset>
      <fieldset className="segmented-field">
        <legend>Layout</legend>
        <div className="segmented">
          {DENSITIES.map((d) => (
            <Choice key={d} name="density" className="segment" checked={a.density === d} onChange={() => set({ density: d })}>
              {d === "comfortable" ? "Comfortable" : "Compact"}
            </Choice>
          ))}
        </div>
      </fieldset>
      <label className="check">
        <input type="checkbox" checked={a.reduceMotion} onChange={(e) => set({ reduceMotion: e.target.checked })} />
        Reduce motion
      </label>
      <div className="card tint preview" aria-hidden="true">
        <span className="mono small">THIS WEEK</span>
        <span className="mono preview-amount">$248.50</span>
        <div className="bar-track"><span className="bar-fill" style={{ width: "62%" }} /></div>
      </div>
    </StepCard>
  );
}

type PresetChoice = (typeof PRIVACY_PRESETS)[number]["id"] | "custom";

function presetFor(privacy: PrivacySettings): PresetChoice {
  const same = (x: PrivacySettings) => PROFILE_ITEMS.every((k) => JSON.stringify(x[k]) === JSON.stringify(privacy[k]));
  return PRIVACY_PRESETS.find((p) => same(privacyForPreset(p.id)))?.id ?? "custom";
}

function PrivacyStep(p: StepProps) {
  const [preset, setPreset] = useState<PresetChoice>(presetFor(p.view.privacy));
  const [custom, setCustom] = useState<PrivacySettings>(p.view.privacy);
  const [emailOptIn, setEmailOptIn] = useState(p.view.emailOptIn);
  const shown = preset === "custom" ? custom : privacyForPreset(preset);
  const visible = PROFILE_ITEMS.filter((k) => shown[k].public);
  return (
    <StepCard
      {...p}
      title="Who can see your profile?"
      intro="Your @username is always public so friends can find you. Everything else is up to you, and you can change it any time in Settings."
      saveLabel="Finish"
      body={() => (preset === "custom" ? { preset, privacy: custom, emailOptIn } : { preset, emailOptIn })}
    >
      <fieldset className="choices">
        <legend className="sr-only">Profile visibility</legend>
        {PRIVACY_PRESETS.map((x, i) => (
          <Choice key={x.id} name="preset" style={vars({ "--i": i })} checked={preset === x.id} onChange={() => setPreset(x.id)}>
            <strong>{x.label}</strong>
            <span className="muted small">{x.description}</span>
          </Choice>
        ))}
        <Choice name="preset" style={vars({ "--i": PRIVACY_PRESETS.length })} checked={preset === "custom"} onChange={() => setPreset("custom")}>
          <strong>Customize</strong>
          <span className="muted small">Choose each item yourself.</span>
        </Choice>
      </fieldset>
      {preset === "custom" && (
        <fieldset>
          <legend>Show on my public profile</legend>
          {PROFILE_ITEMS.map((k) => (
            <label key={k} className="check">
              <input type="checkbox" checked={custom[k].public} onChange={(e) => setCustom({ ...custom, [k]: e.target.checked ? EVERYONE : NOBODY })} />
              {PRIVACY_LABELS[k]}
            </label>
          ))}
        </fieldset>
      )}
      <p className="mono small faint" aria-live="polite">
        &gt; public: @username{visible.length ? `, ${visible.map((k) => PRIVACY_LABELS[k].split(" (")[0]!.toLowerCase()).join(", ")}` : " only"}
      </p>
      <label className="check">
        <input type="checkbox" checked={emailOptIn} onChange={(e) => setEmailOptIn(e.target.checked)} />
        Email me the weekly leaderboard results
      </label>
    </StepCard>
  );
}
