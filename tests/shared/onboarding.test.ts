import { describe, expect, it } from "vitest";
import { DEFAULT_APPEARANCE, validateAppearance } from "../../shared/appearance";
import { DEFAULT_CATEGORIES } from "../../shared/categories";
import {
  ONBOARDING_STEPS,
  SKILLS,
  nextStep,
  privacyForPreset,
  suggestHustles,
  validateInterestsStep,
  validateMotivationStep,
  validatePrivacyStep,
  validateSkillsStep,
} from "../../shared/onboarding";
import { DEFAULT_PRIVACY, EVERYONE, NOBODY, PROFILE_ITEMS } from "../../shared/privacy";

describe("skill catalog", () => {
  it("has unique ids, and every skill points at real categories", () => {
    const ids = SKILLS.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    const cats = new Set(DEFAULT_CATEGORIES.map((c) => c.id));
    for (const s of SKILLS) for (const c of s.categories) expect(cats.has(c), `${s.id} → ${c}`).toBe(true);
  });
});

describe("step validation", () => {
  it("motivation must be one of the choices", () => {
    expect(validateMotivationStep({ motivation: "extra-money" })).toEqual({ ok: true, value: { motivation: "extra-money" } });
    expect(validateMotivationStep({ motivation: "world-domination" }).ok).toBe(false);
  });

  it("skills: known ids only, de-duplicated, capped, with a few custom ones", () => {
    const r = validateSkillsStep({ skills: ["writing", "writing", "design"], customSkills: [" Calligraphy ", "calligraphy"] });
    expect(r).toEqual({ ok: true, value: { skills: ["writing", "design"], customSkills: ["Calligraphy"] } });
    expect(validateSkillsStep({ skills: ["hacking-the-mainframe"], customSkills: [] }).ok).toBe(false);
    expect(validateSkillsStep({ skills: SKILLS.slice(0, 11).map((s) => s.id), customSkills: [] }).ok).toBe(false);
    expect(validateSkillsStep({ skills: [], customSkills: ["a", "b", "c", "d"] }).ok).toBe(false);
    expect(validateSkillsStep({ skills: [], customSkills: ["<script>"] }).ok).toBe(false);
  });

  it("interests: real categories, an hours band, and an optional sane goal", () => {
    expect(validateInterestsStep({ interests: ["delivery", "tutoring"], hoursPerWeek: "2-5", weeklyGoalCents: 15000 })).toEqual({
      ok: true,
      value: { interests: ["delivery", "tutoring"], hoursPerWeek: "2-5", weeklyGoalCents: 15000 },
    });
    expect(validateInterestsStep({ interests: [], hoursPerWeek: null, weeklyGoalCents: null }).ok).toBe(true);
    expect(validateInterestsStep({ interests: ["crypto-mining"], hoursPerWeek: "2-5", weeklyGoalCents: null }).ok).toBe(false);
    expect(validateInterestsStep({ interests: [], hoursPerWeek: "all-of-them", weeklyGoalCents: null }).ok).toBe(false);
    expect(validateInterestsStep({ interests: [], hoursPerWeek: null, weeklyGoalCents: -5 }).ok).toBe(false);
    expect(validateInterestsStep({ interests: [], hoursPerWeek: null, weeklyGoalCents: 1_000_000_01 }).ok).toBe(false);
  });

  it("privacy: presets set who sees the profile, Private is the default, custom is sanitized", () => {
    expect(privacyForPreset("private")).toEqual(DEFAULT_PRIVACY);
    expect(privacyForPreset("show-hustle")).toMatchObject({ showDisplayName: EVERYONE, showSkills: EVERYONE, showCategoryBreakdown: EVERYONE, showTotalEarnings: NOBODY });
    expect(PROFILE_ITEMS.every((k) => privacyForPreset("open-book")[k].public)).toBe(true);
    const custom = validatePrivacyStep({ preset: "custom", privacy: { showBio: true, sneaky: true }, emailOptIn: true });
    expect(custom).toEqual({ ok: true, value: { privacy: { ...privacyForPreset("private"), showBio: EVERYONE }, emailOptIn: true } });
    expect(validatePrivacyStep({ preset: "everyone-everything" }).ok).toBe(false);
  });

  it("appearance: known choices only, defaults to following the system", () => {
    expect(DEFAULT_APPEARANCE.theme).toBe("system");
    expect(validateAppearance({ theme: "dark", accent: "green", density: "compact", reduceMotion: true }).ok).toBe(true);
    expect(validateAppearance({ theme: "neon", accent: "green", density: "compact", reduceMotion: true }).ok).toBe(false);
    expect(validateAppearance({ theme: "dark", accent: "#ff00ff", density: "compact", reduceMotion: true }).ok).toBe(false);
  });
});

describe("progress", () => {
  it("next step is the first one neither done nor skipped", () => {
    expect(nextStep({ completed: [], skipped: [] })).toBe("motivation");
    expect(nextStep({ completed: ["motivation"], skipped: ["skills"] })).toBe("interests");
    expect(nextStep({ completed: [...ONBOARDING_STEPS], skipped: [] })).toBeNull();
  });
});

describe("suggestHustles", () => {
  it("ranks categories by skills and interests, explaining why", () => {
    const s = suggestHustles({ skills: ["writing", "design", "photography"], interests: ["content"] });
    expect(s).toHaveLength(3);
    expect(s[0]).toMatchObject({ categoryId: "content" });
    expect(s[0]?.reasons.join(" ")).toMatch(/interested/i);
    expect(s.find((x) => x.categoryId === "freelance")?.reasons.join(" ")).toMatch(/writing|design/i);
  });

  it("still suggests something with no answers, and never repeats a category", () => {
    const s = suggestHustles({ skills: [], interests: [] });
    expect(s.length).toBe(3);
    expect(new Set(s.map((x) => x.categoryId)).size).toBe(3);
  });
});
