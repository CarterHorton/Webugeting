import { DEFAULT_APPEARANCE, validateAppearance, type Appearance } from "../../../shared/appearance";

/**
 * Puts an account's appearance on <html> (styles.css reads the data attributes) and remembers
 * it on this device, so the next visit paints in the right theme before /me answers.
 */
const KEY = "wb-appearance";

export function applyAppearance(a: Appearance, remember = true): void {
  const root = document.documentElement;
  root.dataset.theme = a.theme;
  root.dataset.accent = a.accent;
  root.dataset.density = a.density;
  if (a.reduceMotion) root.dataset.motion = "reduce";
  else delete root.dataset.motion;
  if (remember) {
    try {
      localStorage.setItem(KEY, JSON.stringify(a));
    } catch {
      // Storage can be off (private mode); the account still has the setting.
    }
  }
}

export function savedAppearance(): Appearance {
  try {
    const v = validateAppearance(JSON.parse(localStorage.getItem(KEY) ?? "null"));
    return v.ok ? v.value : DEFAULT_APPEARANCE;
  } catch {
    return DEFAULT_APPEARANCE;
  }
}

/** Signed out: back to the default look, and this device forgets the last account's. */
export function forgetAppearance(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // Storage can be off; nothing was saved then.
  }
  applyAppearance(DEFAULT_APPEARANCE, false);
}
