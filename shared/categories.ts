import { err, ok, type Result } from "./result";

export interface Category {
  id: string;
  label: string;
  /** true for categories a group created itself. */
  custom?: boolean;
}

export const DEFAULT_CATEGORIES: readonly Category[] = [
  { id: "freelance", label: "Freelance / Services" },
  { id: "delivery", label: "Delivery & Rideshare" },
  { id: "reselling", label: "Reselling & Flipping" },
  { id: "handmade", label: "Crafts & Handmade" },
  { id: "tutoring", label: "Tutoring & Lessons" },
  { id: "pet-care", label: "Pet Care" },
  { id: "yard-work", label: "Lawn & Yard Work" },
  { id: "odd-jobs", label: "Odd Jobs & Labor" },
  { id: "content", label: "Content Creation" },
  { id: "online-sales", label: "Online Store" },
  { id: "food", label: "Food & Baking" },
  { id: "other", label: "Other" },
];

export const MAX_CUSTOM_CATEGORIES = 30;
const DEFAULT_IDS = new Set(DEFAULT_CATEGORIES.map((c) => c.id));

export function isDefaultCategory(id: string): boolean {
  return DEFAULT_IDS.has(id);
}

export function slugifyCategory(label: string): string {
  return label
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** Validates a new group-defined category against the defaults and the group's existing custom ones. */
export function validateCustomCategory(label: string, existingCustom: readonly Category[]): Result<Category> {
  const trimmed = label.trim().replace(/\s+/g, " ");
  if (trimmed.length < 2 || trimmed.length > 32) return err("Category name must be 2-32 characters");
  if (!/^[A-Za-z0-9 &'\-/]+$/.test(trimmed)) {
    return err("Category name may use letters, numbers, spaces and & ' - /");
  }
  const id = `c-${slugifyCategory(trimmed)}`;
  const all = [...DEFAULT_CATEGORIES, ...existingCustom];
  if (all.some((c) => c.id === id || c.label.toLowerCase() === trimmed.toLowerCase())) {
    return err("That category already exists");
  }
  if (existingCustom.length >= MAX_CUSTOM_CATEGORIES) {
    return err(`A group can have at most ${MAX_CUSTOM_CATEGORIES} custom categories`);
  }
  return ok({ id, label: trimmed, custom: true });
}

export function isKnownCategory(id: string, custom: readonly Category[] = []): boolean {
  return isDefaultCategory(id) || custom.some((c) => c.id === id);
}

/**
 * Custom categories are private to a group, so the global (public) stats bucket
 * them as "other" to avoid leaking group-specific names.
 */
export function globalCategoryId(categoryId: string): string {
  return isDefaultCategory(categoryId) ? categoryId : "other";
}

export function categoryLabel(id: string, custom: readonly Category[] = []): string {
  return [...DEFAULT_CATEGORIES, ...custom].find((c) => c.id === id)?.label ?? id;
}
