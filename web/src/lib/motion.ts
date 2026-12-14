/**
 * True when the page should not move: the account's reduce-motion Appearance setting
 * (applyAppearance puts it on <html> as data-motion="reduce") or the device's own setting.
 */
export function prefersStillMotion(): boolean {
  return (
    document.documentElement.dataset.motion === "reduce" ||
    (typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches)
  );
}
