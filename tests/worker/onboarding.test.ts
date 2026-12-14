import { describe, expect, it } from "vitest";
import { DEFAULT_APPEARANCE } from "../../shared/appearance";
import { EVERYONE, NOBODY } from "../../shared/privacy";
import { AppError } from "../../worker/src/errors";
import { UserService } from "../../worker/src/services/user-service";
import { makeStore } from "./helpers";

const t0 = 1_800_000_000_000;

async function expectAppError(p: Promise<unknown>, status: number) {
  await expect(p).rejects.toSatisfy((e: unknown) => e instanceof AppError && e.status === status);
}

async function newUser() {
  const { raw, store } = await makeStore();
  const u = new UserService(store);
  await u.create({ userId: "u1", username: "alice", email: "alice@example.com", passwordHash: "h", googleLinked: false, emailOptIn: false, now: t0 });
  return { u, raw, store };
}

describe("onboarding on the account", () => {
  it("new accounts start onboarding at the first step, with default looks", async () => {
    const { u } = await newUser();
    const me = await u.getMe();
    expect(me.onboarding).toEqual({ status: "new", nextStep: "motivation" });
    expect(me.appearance).toEqual(DEFAULT_APPEARANCE);
  });

  it("accounts from before onboarding existed are marked legacy, not new", async () => {
    const { u, store } = await newUser();
    const rec = (await store.get<Record<string, unknown>>("profile"))!;
    delete rec.onboarding; // what a record written before this feature looks like
    await store.put("profile", rec);
    expect((await u.getMe()).onboarding).toEqual({ status: "legacy", nextStep: "motivation" });
    // Answering a step from Settings starts tracking without making them "new".
    await u.saveOnboardingStep("motivation", { motivation: "compete" });
    expect((await u.getMe()).onboarding.status).toBe("in-progress");
  });

  it("saves each step, moves on, and suggests hustles from the answers", async () => {
    const { u } = await newUser();
    await u.saveOnboardingStep("motivation", { motivation: "extra-money" });
    let v = await u.saveOnboardingStep("skills", { skills: ["writing", "design"], customSkills: ["Calligraphy"] });
    expect(v.status).toBe("in-progress");
    expect(v.nextStep).toBe("interests");
    v = await u.saveOnboardingStep("interests", { interests: ["content"], hoursPerWeek: "2-5", weeklyGoalCents: 10000 });
    expect(v.profile).toMatchObject({ motivation: "extra-money", skills: ["writing", "design"], customSkills: ["Calligraphy"], weeklyGoalCents: 10000 });
    expect(v.suggestions[0]?.categoryId).toBe("content");
  });

  it("rejects bad answers without changing anything", async () => {
    const { u } = await newUser();
    await expectAppError(u.saveOnboardingStep("skills", { skills: ["nope"] }), 400);
    expect((await u.onboardingView()).progress.completed).toEqual([]);
  });

  it("appearance and privacy steps change the account itself", async () => {
    const { u } = await newUser();
    await u.saveOnboardingStep("appearance", { theme: "dark", accent: "green", density: "compact", reduceMotion: true });
    await u.saveOnboardingStep("privacy", { preset: "show-hustle", emailOptIn: true });
    const me = await u.getMe();
    expect(me.appearance).toEqual({ theme: "dark", accent: "green", density: "compact", reduceMotion: true });
    expect(me.privacy).toMatchObject({ showDisplayName: EVERYONE, showSkills: EVERYONE, showTotalEarnings: NOBODY });
    expect(me.emailOptIn).toBe(true);
  });

  it("skipping and finishing", async () => {
    const { u } = await newUser();
    await u.skipOnboardingStep("motivation");
    expect((await u.getMe()).onboarding.nextStep).toBe("skills");
    await u.saveOnboardingStep("skills", { skills: ["pets"], customSkills: [] });
    await u.finishOnboarding(t0 + 5);
    const v = await u.onboardingView();
    expect(v.status).toBe("done");
    expect(v.nextStep).toBeNull();
    expect(v.progress.skipped).toEqual(["motivation", "interests", "suggestions", "appearance", "privacy"]);
    // Answers can still be changed afterwards (Settings reuses the steps).
    await u.saveOnboardingStep("motivation", { motivation: "compete" });
    expect((await u.onboardingView()).status).toBe("done");
  });

  it("skills appear on the public profile only when shown", async () => {
    const { u } = await newUser();
    await u.saveOnboardingStep("skills", { skills: ["writing"], customSkills: ["Calligraphy"] });
    expect((await u.getPublicProfile()).skills).toBeUndefined();
    await u.saveOnboardingStep("privacy", { preset: "custom", privacy: { showSkills: true } });
    expect((await u.getPublicProfile()).skills).toEqual(["Writing", "Calligraphy"]);
  });

  it("a privacy preset leaves the budget items as they were", async () => {
    const { u } = await newUser();
    await u.updateProfile({ privacy: { showSavingsRate: { friends: true }, showSpendingTotals: { members: false } } });
    await u.saveOnboardingStep("privacy", { preset: "open-book" });
    const me = await u.getMe();
    expect(me.privacy.showBio).toEqual(EVERYONE);
    expect(me.privacy.showSavingsRate).toEqual({ members: false, friends: true, public: false });
    expect(me.privacy.showSpendingTotals).toEqual(NOBODY);
  });

  it("stores answers encrypted, like everything else", async () => {
    const { u, raw } = await newUser();
    await u.saveOnboardingStep("skills", { skills: [], customSkills: ["Underwater basket weaving"] });
    expect(JSON.stringify([...raw.data.values()])).not.toContain("basket");
  });
});
