/**
 * How the site looks for one person: saved on their account, so it follows them to every
 * device. The web app applies it as data attributes on <html>; the kit's styles do the rest.
 */
export const THEMES = ["system", "light", "dark"] as const;
export const ACCENTS = ["blue", "green", "purple", "orange", "pink", "teal"] as const;
export const DENSITIES = ["comfortable", "compact"] as const;

export interface Appearance {
  theme: (typeof THEMES)[number];
  accent: (typeof ACCENTS)[number];
  density: (typeof DENSITIES)[number];
  /** Turn off animations, on top of the device's own reduce-motion setting. */
  reduceMotion: boolean;
}

export const DEFAULT_APPEARANCE: Appearance = { theme: "system", accent: "blue", density: "comfortable", reduceMotion: false };

const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === "string" && (list as readonly string[]).includes(v);

export function validateAppearance(input: unknown): { ok: true; value: Appearance } | { ok: false; error: string } {
  const b = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  if (!oneOf(THEMES, b.theme)) return { ok: false, error: "Pick a theme" };
  if (!oneOf(ACCENTS, b.accent)) return { ok: false, error: "Pick an accent color" };
  if (!oneOf(DENSITIES, b.density)) return { ok: false, error: "Pick a layout density" };
  if (typeof b.reduceMotion !== "boolean") return { ok: false, error: "Choose whether to reduce motion" };
  return { ok: true, value: { theme: b.theme, accent: b.accent, density: b.density, reduceMotion: b.reduceMotion } };
}
