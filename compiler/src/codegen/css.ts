import type { IrUnit, IrView, StyleRule } from "../ir.ts";

/** Defaults for built-in elements. `:where` keeps their specificity at zero, so any style wins. */
const BASE = `*, ::before, ::after { box-sizing: border-box; }
body { margin: 0; color: #000000; background-color: #FFFFFF; font-family: system-ui, sans-serif; line-height: 1.5; }
:where(h1, h2, h3, h4, h5, h6, p, ul, table) { margin: 0; padding: 0; }
:where(ul) { list-style: none; }
:where(.ax-column) { display: flex; flex-direction: column; }
:where(.ax-row) { display: flex; flex-direction: row; }
:where(.ax-grid) { display: grid; }
:where(img) { max-width: 100%; }
:where(table) { border-collapse: collapse; width: 100%; }
:where(caption) { text-align: start; }
:where(th, td) { padding: 0.5rem; text-align: start; }
:where(a) { color: inherit; }
:where(button, input, select, textarea) { font: inherit; color: inherit; background-color: transparent; border: 1px solid currentColor; border-radius: 4px; padding: 0.375rem 0.75rem; }
:where(button, select) { cursor: pointer; }
:where(button:disabled) { cursor: not-allowed; opacity: 0.6; }
:where(.ax-field, .ax-field > label) { display: flex; flex-direction: column; gap: 0.25rem; }
:where(.ax-check) { display: flex; gap: 0.5rem; align-items: center; }
:where(.ax-error:empty) { display: none; }
:where([tabindex="-1"]:focus) { outline: none; }
`;

export function collectRules(views: IrView[]): StyleRule[] {
  return views.flatMap((v): StyleRule[] => {
    switch (v.op) {
      case "element": return [...(v.style ? [v.style] : []), ...v.conditional.map((c) => c.rule), ...collectRules(v.children)];
      case "component": return collectRules(v.children ?? []);
      case "for": return collectRules(v.body);
      case "if": return collectRules([...v.then, ...v.else]);
      case "match": return v.arms.flatMap((a) => collectRules(a.body));
      case "slot": return [];
    }
  });
}

const rule = (selector: string, props: [string, string][]): string =>
  props.length === 0 ? "" : `${selector} { ${props.map(([k, v]) => `${k}: ${v};`).join(" ")} }\n`;

/**
 * Class names are hashes of rule content, so identical styles share one rule and rule order carries
 * no meaning. Conditional rules double their class to outrank unconditional ones.
 */
export function linkCss(units: IrUnit[], rulesOf: (u: IrUnit) => StyleRule[]): string {
  const tokens = units.find((u) => u.kind === "design")?.tokens ?? [];
  const root = tokens.filter((t) => t.category !== "breakpoint").map((t) => `  --${t.category}-${t.name}: ${t.css};\n`).join("");
  const breakpoint = (name: string): string => tokens.find((t) => t.category === "breakpoint" && t.name === name)!.css;
  const rules = new Map(units.flatMap(rulesOf).map((r) => [r.className, r]));
  const sorted = [...rules.values()].sort((a, b) => Number(a.conditional) - Number(b.conditional) || (a.className < b.className ? -1 : 1));
  const body = sorted.map((r) => {
    const selector = r.conditional ? `.${r.className}.${r.className}` : `.${r.className}`;
    const below = r.below.map((b) => ({ size: breakpoint(b.breakpoint), css: rule(selector, b.props).trimEnd() }));
    below.sort((a, b) => parseFloat(b.size) - parseFloat(a.size));
    return rule(selector, r.base) + rule(`${selector}:hover`, r.hover) + below.map((b) => `@media (width < ${b.size}) { ${b.css} }\n`).join("");
  });
  return `${root === "" ? "" : `:root {\n${root}}\n`}${BASE}${body.join("")}`;
}
