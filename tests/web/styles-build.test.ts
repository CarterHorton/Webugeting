import { readFileSync } from "node:fs";
import { transform } from "lightningcss";
import { describe, expect, it } from "vitest";

/**
 * The production build minifies styles.css with Lightning CSS. An `animation` shorthand with no
 * keyframe name (the name set later by `animation-name`) is minified to `animation: none`, which
 * drops its duration and timing: the homepage intro then never played in production.
 */
describe("styles.css after production minification", () => {
  const source = readFileSync(new URL("../../web/src/styles.css", import.meta.url));
  const { code } = transform({ filename: "styles.css", code: source, minify: true });
  const css = code.toString();

  it("keeps every animation except the reduce-motion overrides", () => {
    const stripped = css.match(/[^{}]*\{[^{}]*animation:none(?!!important)[^{}]*\}/g) ?? [];
    expect(stripped).toEqual([]);
  });

  // The <body> box is only as tall as the page's content; the root's background fills the whole
  // window (and the overscroll), so the dot grid has to be painted there.
  it("paints the dot grid on the root, not on <body>", () => {
    const rules = css.match(/[^{}]*\{[^{}]*background-image:var\(--dot-grid\)[^{}]*\}/g) ?? [];
    expect(rules.length).toBeGreaterThan(0);
    for (const rule of rules) expect(rule.slice(0, rule.indexOf("{")).trim()).toBe(":root");
  });

  // A textarea's default `resize: both` let its drag handle pull it wider than its card.
  it("lets text areas grow taller but never wider than their card", () => {
    const rules = css.match(/(?<=^|})[^{}]*\btextarea\b[^{}]*\{[^{}]*\}/g) ?? [];
    const declarations = rules.map((r) => r.slice(r.indexOf("{")));
    expect(declarations.some((d) => d.includes("resize:vertical"))).toBe(true);
    expect(declarations.some((d) => d.includes("max-width:100%"))).toBe(true);
  });

  /** The declarations of every top-level rule whose selector is exactly `selector`. */
  const rulesFor = (selector: string) =>
    [...css.matchAll(/(?<=^|})([^{}@]*)\{([^{}]*)\}/g)].filter((m) => m[1]?.trim() === selector).map((m) => m[2] ?? "");

  // Long unbroken words (usernames, category names, pasted links) pushed cards past a phone screen.
  // scripts/overflow-audit.mjs checks the whole app in a browser; these pin the rules it relies on.
  it("wraps long unbroken words anywhere", () => {
    expect(rulesFor("body").some((d) => d.includes("overflow-wrap:anywhere"))).toBe(true);
  });

});
