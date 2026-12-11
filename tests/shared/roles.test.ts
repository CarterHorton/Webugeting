import { describe, expect, it } from "vitest";
import { canAct, canGrant, canReviewConversation, isDiscoverable, isStaff, ROLES, validateReason } from "../../shared/roles";

describe("staff permissions", () => {
  it("knows who is staff", () => {
    expect(isStaff("user")).toBe(false);
    expect(isStaff("moderator")).toBe(true);
    expect(isStaff("owner")).toBe(true);
  });

  it("moderators review and suspend regular users only", () => {
    for (const a of ["view", "suspend", "review-dms"] as const) {
      expect(canAct("moderator", a, "user", false)).toBe(true);
      expect(canAct("moderator", a, "moderator", false)).toBe(false);
      expect(canAct("moderator", a, "admin", false)).toBe(false);
    }
    expect(canAct("moderator", "delete", "user", false)).toBe(false);
    expect(canAct("moderator", "view-email", "user", false)).toBe(false);
  });

  it("admins can also delete and see emails, but not other admins or the owner", () => {
    expect(canAct("admin", "delete", "moderator", false)).toBe(true);
    expect(canAct("admin", "view-email", "user", false)).toBe(true);
    expect(canAct("admin", "delete", "admin", false)).toBe(false);
    expect(canAct("admin", "suspend", "owner", false)).toBe(false);
  });

  it("nobody acts on themselves, and regular users act on no one", () => {
    expect(canAct("owner", "suspend", "user", true)).toBe(false);
    expect(canAct("owner", "delete", "user", true)).toBe(false);
    expect(canAct("user", "view", "user", false)).toBe(false);
  });

  it("owners grant admin; admins grant moderator; nobody makes owners", () => {
    expect(canGrant("owner", "user", "admin")).toBe(true);
    expect(canGrant("owner", "admin", "user")).toBe(true);
    expect(canGrant("admin", "user", "moderator")).toBe(true);
    expect(canGrant("admin", "moderator", "user")).toBe(true);
    expect(canGrant("admin", "user", "admin")).toBe(false);
    expect(canGrant("admin", "admin", "user")).toBe(false);
    expect(canGrant("owner", "user", "owner")).toBe(false);
    expect(canGrant("moderator", "user", "moderator")).toBe(false);
    expect(canGrant("owner", "user", "user")).toBe(false); // no change
  });

  it("a conversation can be reviewed only if staff outrank both people in it", () => {
    expect(canReviewConversation("moderator", "user", "user", false)).toBe(true);
    expect(canReviewConversation("moderator", "user", "owner", false)).toBe(false);
    expect(canReviewConversation("moderator", "user", "moderator", false)).toBe(false);
    expect(canReviewConversation("admin", "user", "moderator", false)).toBe(true);
    expect(canReviewConversation("admin", "user", "owner", false)).toBe(false);
    expect(canReviewConversation("owner", "admin", "user", false)).toBe(true);
    expect(canReviewConversation("moderator", "user", "moderator", true)).toBe(true); // their own conversation
  });

  it("nobody below the owner can touch the owner in any way", () => {
    for (const actor of ["user", "moderator", "admin"] as const) {
      for (const action of ["view", "view-email", "suspend", "review-dms", "delete"] as const) expect(canAct(actor, action, "owner", false)).toBe(false);
      for (const to of ROLES) expect(canGrant(actor, "owner", to)).toBe(false);
    }
    for (const actor of ROLES) for (const from of ROLES) expect(canGrant(actor, from, "owner")).toBe(false);
    expect(canGrant("owner", "owner", "admin")).toBe(false);
  });

  it("nobody can lift anyone to their own rank or above", () => {
    expect(canGrant("admin", "user", "admin")).toBe(false);
    expect(canGrant("admin", "moderator", "admin")).toBe(false);
    expect(canGrant("admin", "admin", "user")).toBe(false);
    expect(canGrant("moderator", "user", "moderator")).toBe(false);
    expect(canGrant("admin", "user", "moderator")).toBe(true);
  });

  it("only the owner is hidden from username lookups", () => {
    expect(isDiscoverable("owner")).toBe(false);
    expect(["user", "moderator", "admin"].every((r) => isDiscoverable(r as "user"))).toBe(true);
  });

  it("requires a real reason for sensitive actions", () => {
    expect(validateReason("spam")).toEqual({ ok: false, error: expect.stringMatching(/reason/i) });
    expect(validateReason("  Reported for harassment in report #12  ")).toEqual({ ok: true, value: "Reported for harassment in report #12" });
    expect(validateReason("x".repeat(600)).ok).toBe(false);
  });
});
