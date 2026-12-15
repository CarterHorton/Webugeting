import { readdirSync, readFileSync } from "node:fs";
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

  it("never makes a grid column wider than a phone screen", () => {
    expect(rulesFor(".grid").some((d) => d.includes("minmax(min(320px,100%),1fr)"))).toBe(true);
  });

  it("scrolls wide tables inside their card", () => {
    expect(rulesFor(".table-scroll").some((d) => d.includes("overflow-x:auto"))).toBe(true);
  });

  it("lets the chat box shrink so Send stays on screen", () => {
    expect(rulesFor(".chat-form input").some((d) => d.includes("min-width:0"))).toBe(true);
  });

  it("turns the sidebar into an icon rail between phone and desktop widths", () => {
    expect(css).toMatch(/@media \(width>=701px\) and \(width<=1080px\)\{\.app-shell\{grid-template-columns:72px/);
  });

  // overflow-wrap:anywhere also lets a table column or a checkbox label shrink to one letter a line
  // ("@maya" read top to bottom), so those keep words whole and the table scrolls instead.
  it("keeps words whole in table cells and checkbox labels", () => {
    expect(rulesFor("th,td").some((d) => d.includes("overflow-wrap:normal"))).toBe(true);
    expect(rulesFor("label.check").some((d) => d.includes("overflow-wrap:break-word"))).toBe(true);
    expect(rulesFor("td.wrap").some((d) => d.includes("overflow-wrap:anywhere") && d.includes("min-width:12rem"))).toBe(true);
  });

  it("keeps ranks and dates on one line", () => {
    expect(rulesFor(".ranks tbody td:first-child,.entries tbody td:first-child").some((d) => d.includes("white-space:nowrap"))).toBe(true);
  });

  // A visually hidden header is absolutely positioned: without this it sits out on the page, past the
  // table's far edge, and the whole page scrolls sideways.
  it("makes the table scroll box hold its absolutely positioned headers", () => {
    expect(rulesFor(".table-scroll").some((d) => d.includes("position:relative"))).toBe(true);
  });
});

describe("tables in web/src", () => {
  it("are each wrapped in a .table-scroll box", () => {
    const dir = new URL("../../web/src/", import.meta.url);
    const files = readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".tsx"));
    const unwrapped: string[] = [];
    for (const f of files) {
      const lines = readFileSync(new URL(f, dir), "utf8").split("\n");
      lines.forEach((line, i) => {
        if (/<table[\s>]/.test(line) && !lines[i - 1]?.includes('className="table-scroll"')) unwrapped.push(`${f}:${i + 1}`);
      });
    }
    expect(files.length).toBeGreaterThan(0);
    expect(unwrapped).toEqual([]);
  });
});
