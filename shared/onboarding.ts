import { DEFAULT_CATEGORIES, isDefaultCategory } from "./categories";
import { DEFAULT_PRIVACY, EVERYONE, PROFILE_ITEMS, sanitizePrivacy, type PrivacySettings } from "./privacy";

/**
 * Onboarding: the questions, their validation, privacy presets and hustle suggestions.
 * Pure, so the browser can preview results instantly and the Worker re-validates.
 * Design and reasoning: docs/ONBOARDING.md.
 */

export const ONBOARDING_STEPS = ["motivation", "skills", "interests", "suggestions", "appearance", "privacy"] as const;
export type OnboardingStep = (typeof ONBOARDING_STEPS)[number];

export function isOnboardingStep(v: unknown): v is OnboardingStep {
  return typeof v === "string" && (ONBOARDING_STEPS as readonly string[]).includes(v);
}

export interface OnboardingProgress {
  completed: OnboardingStep[];
  skipped: OnboardingStep[];
}

/** First step neither done nor skipped, or null when all are. */
export function nextStep(p: OnboardingProgress): OnboardingStep | null {
  return ONBOARDING_STEPS.find((s) => !p.completed.includes(s) && !p.skipped.includes(s)) ?? null;
}

// ----- step 1: motivation -----

export const MOTIVATIONS = [
  { id: "extra-money", label: "Earn some extra money" },
  { id: "test-idea", label: "Test a business idea" },
  { id: "build-habit", label: "Build a side-hustle habit" },
  { id: "compete", label: "Compete with friends" },
  { id: "exploring", label: "Just exploring" },
] as const;
export type Motivation = (typeof MOTIVATIONS)[number]["id"];

// ----- step 2: skills -----

export const SKILL_GROUPS = ["Creative", "Hands-on", "Tech", "People", "Care & teaching", "Selling & business"] as const;

export interface Skill {
  id: string;
  label: string;
  group: (typeof SKILL_GROUPS)[number];
  /** Categories this skill helps with, best fit first. */
  categories: readonly string[];
}

export const SKILLS: readonly Skill[] = [
  { id: "writing", label: "Writing", group: "Creative", categories: ["freelance", "content"] },
  { id: "design", label: "Graphic design", group: "Creative", categories: ["freelance", "content", "online-sales"] },
  { id: "photography", label: "Photography & video", group: "Creative", categories: ["content", "freelance"] },
  { id: "music", label: "Music", group: "Creative", categories: ["tutoring", "content"] },
  { id: "crafts", label: "Crafting & making", group: "Creative", categories: ["handmade", "online-sales"] },
  { id: "baking", label: "Cooking & baking", group: "Hands-on", categories: ["food", "handmade"] },
  { id: "repairs", label: "Repairs & fixing things", group: "Hands-on", categories: ["odd-jobs", "reselling"] },
  { id: "gardening", label: "Gardening & yard work", group: "Hands-on", categories: ["yard-work", "odd-jobs"] },
  { id: "cleaning", label: "Cleaning & organizing", group: "Hands-on", categories: ["odd-jobs"] },
  { id: "driving", label: "Driving", group: "Hands-on", categories: ["delivery", "odd-jobs"] },
  { id: "coding", label: "Coding & websites", group: "Tech", categories: ["freelance", "online-sales"] },
  { id: "tech-help", label: "Tech support", group: "Tech", categories: ["freelance", "tutoring"] },
  { id: "social-media", label: "Social media", group: "Tech", categories: ["content", "freelance", "online-sales"] },
  { id: "spreadsheets", label: "Spreadsheets & data", group: "Tech", categories: ["freelance", "tutoring"] },
  { id: "customer-service", label: "Talking with customers", group: "People", categories: ["reselling", "delivery", "online-sales"] },
  { id: "events", label: "Planning events", group: "People", categories: ["freelance", "food"] },
  { id: "languages", label: "Speaking another language", group: "People", categories: ["tutoring", "freelance"] },
  { id: "teaching", label: "Teaching & tutoring", group: "Care & teaching", categories: ["tutoring", "content"] },
  { id: "pets", label: "Caring for animals", group: "Care & teaching", categories: ["pet-care"] },
  { id: "childcare", label: "Childcare", group: "Care & teaching", categories: ["odd-jobs", "tutoring"] },
  { id: "fitness", label: "Fitness & coaching", group: "Care & teaching", categories: ["tutoring", "content"] },
  { id: "selling", label: "Selling & negotiating", group: "Selling & business", categories: ["reselling", "online-sales"] },
  { id: "thrifting", label: "Spotting deals", group: "Selling & business", categories: ["reselling"] },
  { id: "bookkeeping", label: "Money & bookkeeping", group: "Selling & business", categories: ["freelance"] },
  { id: "marketing", label: "Marketing", group: "Selling & business", categories: ["online-sales", "content", "freelance"] },
];

export const MAX_SKILLS = 10;
export const MAX_CUSTOM_SKILLS = 3;
const CUSTOM_SKILL_RE = /^[\p{L}\p{N}][\p{L}\p{N} &'.,+/-]{0,29}$/u;
const skillById = new Map(SKILLS.map((s) => [s.id, s]));

// ----- step 3: interests -----

export const HOURS_BANDS = [
  { id: "0-2", label: "Under 2 hours" },
  { id: "2-5", label: "2–5 hours" },
  { id: "5-10", label: "5–10 hours" },
  { id: "10+", label: "10+ hours" },
] as const;
export type HoursBand = (typeof HOURS_BANDS)[number]["id"];

/** $100,000 a week is plenty of headroom; anything above is a typo. */
export const MAX_WEEKLY_GOAL_CENTS = 10_000_000;

// ----- what gets stored -----

export interface HustleProfile {
  motivation: Motivation | null;
  skills: string[];
  customSkills: string[];
  interests: string[];
  hoursPerWeek: HoursBand | null;
  weeklyGoalCents: number | null;
}

export const EMPTY_HUSTLE_PROFILE: HustleProfile = {
  motivation: null,
  skills: [],
  customSkills: [],
  interests: [],
  hoursPerWeek: null,
  weeklyGoalCents: null,
};

type Result<T> = { ok: true; value: T } | { ok: false; error: string };
const obj = (v: unknown) => (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

export function validateMotivationStep(input: unknown): Result<Pick<HustleProfile, "motivation">> {
  const m = obj(input).motivation;
  if (!MOTIVATIONS.some((x) => x.id === m)) return { ok: false, error: "Pick what brings you here" };
  return { ok: true, value: { motivation: m as Motivation } };
}

export function validateSkillsStep(input: unknown): Result<Pick<HustleProfile, "skills" | "customSkills">> {
  const b = obj(input);
  const skills = [...new Set(strings(b.skills))];
  if (skills.some((id) => !skillById.has(id))) return { ok: false, error: "Unknown skill" };
  if (skills.length > MAX_SKILLS) return { ok: false, error: `Pick up to ${MAX_SKILLS} skills` };
  const custom: string[] = [];
  for (const raw of strings(b.customSkills)) {
    const v = raw.trim().replace(/\s+/g, " ");
    if (!v) continue;
    if (!CUSTOM_SKILL_RE.test(v)) return { ok: false, error: "Your own skills can use letters, numbers and simple punctuation, up to 30 characters" };
    if (!custom.some((c) => c.toLowerCase() === v.toLowerCase())) custom.push(v);
  }
  if (custom.length > MAX_CUSTOM_SKILLS) return { ok: false, error: `Add up to ${MAX_CUSTOM_SKILLS} of your own skills` };
  return { ok: true, value: { skills, customSkills: custom } };
}

export function validateInterestsStep(input: unknown): Result<Pick<HustleProfile, "interests" | "hoursPerWeek" | "weeklyGoalCents">> {
  const b = obj(input);
  const interests = [...new Set(strings(b.interests))];
  if (interests.some((id) => !isDefaultCategory(id))) return { ok: false, error: "Unknown side hustle" };
  const hours = b.hoursPerWeek ?? null;
  if (hours !== null && !HOURS_BANDS.some((h) => h.id === hours)) return { ok: false, error: "Pick how much time you have" };
  const goal = b.weeklyGoalCents ?? null;
  if (goal !== null && (typeof goal !== "number" || !Number.isInteger(goal) || goal <= 0 || goal > MAX_WEEKLY_GOAL_CENTS)) {
    return { ok: false, error: "Set a weekly goal between $0.01 and $100,000, or leave it empty" };
  }
  return { ok: true, value: { interests, hoursPerWeek: hours as HoursBand | null, weeklyGoalCents: goal as number | null } };
}

// ----- step 6: privacy -----

export const PRIVACY_PRESETS = [
  { id: "private", label: "Private", description: "Only your @username is public. Nothing else." },
  { id: "show-hustle", label: "Show my hustle", description: "Your name, bio, skills and which kinds of hustle you do. No amounts." },
  { id: "open-book", label: "Open book", description: "Everything, including your total earnings and recent notes." },
] as const;
export type PrivacyPreset = (typeof PRIVACY_PRESETS)[number]["id"];

/** A preset's profile items; budget items keep the defaults here (the Worker keeps the user's own, see `withProfileItems`). */
export function privacyForPreset(preset: PrivacyPreset): PrivacySettings {
  if (preset === "show-hustle") return { ...DEFAULT_PRIVACY, showDisplayName: EVERYONE, showBio: EVERYONE, showSkills: EVERYONE, showCategoryBreakdown: EVERYONE };
  if (preset === "open-book") return { ...DEFAULT_PRIVACY, ...Object.fromEntries(PROFILE_ITEMS.map((k) => [k, EVERYONE])) };
  return { ...DEFAULT_PRIVACY };
}

/** `current` with the profile items taken from `chosen`: the privacy step only covers those. */
export function withProfileItems(current: PrivacySettings, chosen: PrivacySettings): PrivacySettings {
  return { ...current, ...Object.fromEntries(PROFILE_ITEMS.map((k) => [k, chosen[k]])) };
}

export function validatePrivacyStep(input: unknown): Result<{ privacy: PrivacySettings; emailOptIn: boolean }> {
  const b = obj(input);
  const emailOptIn = b.emailOptIn === true;
  if (b.preset === "custom") return { ok: true, value: { privacy: sanitizePrivacy(b.privacy), emailOptIn } };
  if (!PRIVACY_PRESETS.some((p) => p.id === b.preset)) return { ok: false, error: "Pick who can see your profile" };
  return { ok: true, value: { privacy: privacyForPreset(b.preset as PrivacyPreset), emailOptIn } };
}

// ----- step 4: suggestions -----

export interface HustleSuggestion {
  categoryId: string;
  reasons: string[];
}

/** Used when someone skipped everything: broadly accessible hustles. */
const STARTERS = ["odd-jobs", "reselling", "delivery", "freelance"];

/**
 * Top 3 categories for this person. An interest counts 3, each matching skill 2 (1 if the
 * category is only a secondary fit). Ties go to the app's category order.
 */
export function suggestHustles(p: Pick<HustleProfile, "skills" | "interests">, n = 3): HustleSuggestion[] {
  const score = new Map<string, number>();
  const why = new Map<string, { interested: boolean; skills: string[] }>();
  const note = (cat: string) => why.get(cat) ?? why.set(cat, { interested: false, skills: [] }).get(cat)!;
  for (const id of p.interests) {
    if (!isDefaultCategory(id)) continue;
    score.set(id, (score.get(id) ?? 0) + 3);
    note(id).interested = true;
  }
  for (const id of p.skills) {
    const skill = skillById.get(id);
    if (!skill) continue;
    skill.categories.forEach((cat, i) => {
      score.set(cat, (score.get(cat) ?? 0) + (i === 0 ? 2 : 1));
      note(cat).skills.push(skill.label.toLowerCase());
    });
  }
  const order = DEFAULT_CATEGORIES.map((c) => c.id);
  const ranked = [...score.entries()].sort((a, b) => b[1] - a[1] || order.indexOf(a[0]) - order.indexOf(b[0])).map(([id]) => id);
  for (const s of STARTERS) if (!ranked.includes(s)) ranked.push(s);

  return ranked.slice(0, n).map((categoryId) => {
    const w = why.get(categoryId);
    const reasons: string[] = [];
    if (w?.interested) reasons.push("You said you're interested in it");
    if (w?.skills.length) reasons.push(`It uses your ${listJoin(w.skills.slice(0, 3))} skills`);
    if (!reasons.length) reasons.push("Easy to start with no special skills or tools");
    return { categoryId, reasons };
  });
}

function listJoin(items: string[]): string {
  return items.length <= 1 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}
