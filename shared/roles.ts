/**
 * Staff roles and what each may do. Pure rules shared by the Worker (which enforces them)
 * and the admin dashboard (which only hides buttons that would be refused).
 *
 * owner: set once with the bootstrap token; grants and removes admins. Can't be changed here.
 * admin: everything a moderator can, plus deleting accounts, seeing emails, granting moderators.
 * moderator: finds users, reviews their direct messages (with a reason), removes messages, suspends.
 */
export const ROLES = ["user", "moderator", "admin", "owner"] as const;
export type Role = (typeof ROLES)[number];

const RANK: Record<Role, number> = { user: 0, moderator: 1, admin: 2, owner: 3 };

export type StaffAction = "view" | "view-email" | "suspend" | "review-dms" | "delete";

const MIN_ROLE: Record<StaffAction, Role> = {
  view: "moderator",
  suspend: "moderator",
  "review-dms": "moderator",
  "view-email": "admin",
  delete: "admin",
};

export function isRole(v: unknown): v is Role {
  return typeof v === "string" && (ROLES as readonly string[]).includes(v);
}

/**
 * Whether other people can find this account by username (profile page, friend requests).
 * The owner can't be looked up, so nobody can target them; they can still reach out first.
 */
export function isDiscoverable(role: Role): boolean {
  return role !== "owner";
}

export function isStaff(role: Role): boolean {
  return RANK[role] >= RANK.moderator;
}

/** Staff act only on people ranked below them, and never on themselves. */
export function canAct(actor: Role, action: StaffAction, target: Role, self: boolean): boolean {
  if (self) return action === "view" || action === "view-email" ? RANK[actor] >= RANK[MIN_ROLE[action]] : false;
  return RANK[actor] >= RANK[MIN_ROLE[action]] && RANK[target] < RANK[actor];
}

/**
 * A direct-message conversation has two people in it, so staff must outrank both to read it
 * or remove messages from it. Otherwise a moderator could open a user's chat with the owner.
 * Staff may review a conversation they're in themselves (QUESTIONS.md A19).
 */
export function canReviewConversation(actor: Role, target: Role, peer: Role, peerIsSelf: boolean): boolean {
  return canAct(actor, "review-dms", target, false) && (peerIsSelf || canAct(actor, "review-dms", peer, false));
}

/** Owners set anyone (but the owner) to user/moderator/admin; admins move people between user and moderator. */
export function canGrant(actor: Role, from: Role, to: Role): boolean {
  if (from === to || from === "owner" || to === "owner") return false;
  if (actor === "owner") return true;
  if (actor === "admin") return RANK[from] < RANK.admin && RANK[to] < RANK.admin;
  return false;
}

export const REASON_MIN = 10;
export const REASON_MAX = 500;

/** Reviewing messages, suspending and deleting all need a reason, which goes in the audit log. */
export function validateReason(raw: unknown): { ok: true; value: string } | { ok: false; error: string } {
  const value = typeof raw === "string" ? raw.trim() : "";
  if (value.length < REASON_MIN) return { ok: false, error: `Give a reason (at least ${REASON_MIN} characters); it goes in the audit log` };
  if (value.length > REASON_MAX) return { ok: false, error: `Keep the reason under ${REASON_MAX} characters` };
  return { ok: true, value };
}
