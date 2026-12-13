import { describe, expect, it } from "vitest";
import { looksLikeStaff, validateDisplayName } from "../../shared/impersonation";
import { validateNewUsername, validateUsername } from "../../shared/username";

describe("names that look like staff", () => {
  it("blocks the obvious ones and anything containing them", () => {
    for (const n of ["admin", "administrator", "the_admin", "realadmin", "sysadmin", "moderator", "webudgeting", "webudgeting_help", "support", "supportteam", "official_jane", "security", "superuser", "webmaster", "postmaster", "noreply", "verified_sam", "founder"]) {
      expect(looksLikeStaff(n), n).toBe(true);
    }
  });

  it("blocks the app's own name, CachedOut, in any spelling", () => {
    for (const n of ["cachedout", "cached_out", "cachedout_help", "the_cachedout_team", "C4ch3dOut", "CachedOutHQ"]) {
      expect(looksLikeStaff(n), n).toBe(true);
    }
    expect(validateDisplayName("Cached Out").ok).toBe(false);
    expect(validateDisplayName("CachedOut Team").ok).toBe(false);
    expect(validateNewUsername("cachedout_official").ok).toBe(false);
    expect(looksLikeStaff("cashed_out_mike")).toBe(false);
  });

  it("blocks short role words when they stand alone", () => {
    for (const n of ["root", "mod", "mod_jane", "jane_mods", "staff", "owner", "the_owner", "help", "info", "system", "ceo", "billing", "abuse"]) {
      expect(looksLikeStaff(n), n).toBe(true);
    }
  });

  it("sees through lookalike spellings", () => {
    for (const n of ["4dm1n", "adm1n", "@dmin", "a_d_m_i_n", "aaddmmiinn", "m0derator", "supp0rt", "5upport", "s3curity", "ADMIN", "Аdmin" /* Cyrillic А */, "ádmín"]) {
      expect(looksLikeStaff(n), n).toBe(true);
    }
  });

  it("leaves ordinary names alone", () => {
    for (const n of ["maya", "jordan", "badminton_pro", "modern_mom", "model_citizen", "rooted", "beetroot", "information_age", "helpful_hank", "systematic", "homeowner", "staffy_lover", "mo_d", "cami", "team_rocket"]) {
      expect(looksLikeStaff(n), n).toBe(false);
    }
  });

  it("new usernames must pass; looking up existing ones still works", () => {
    expect(validateNewUsername("admin_jane").ok).toBe(false);
    expect(validateNewUsername("jane_doe")).toEqual({ ok: true, value: "jane_doe" });
    expect(validateUsername("admin").ok).toBe(false); // was already reserved outright
    expect(validateUsername("owner").ok).toBe(true); // an existing local account can still be found
    expect(validateUsername("support_crew").ok).toBe(true); // lookups don't apply the new rule
  });

  it("display names get the same check, plus no fake verification marks", () => {
    expect(validateDisplayName("CachedOut Support").ok).toBe(false);
    expect(validateDisplayName("Admin Team").ok).toBe(false);
    expect(validateDisplayName("M0D Jane").ok).toBe(false);
    expect(validateDisplayName("Jane ✓").ok).toBe(false);
    expect(validateDisplayName("Jane ✔️").ok).toBe(false);
    expect(validateDisplayName("  Jane Doe  ")).toEqual({ ok: true, value: "Jane Doe" });
    expect(validateDisplayName("")).toEqual({ ok: true, value: "" });
    expect(validateDisplayName("x".repeat(51)).ok).toBe(false);
  });
});
