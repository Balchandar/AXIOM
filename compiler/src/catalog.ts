import { BOOLEAN, NUMBER, ROUTE, TEXT, type Type } from "./types.ts";

/** The built-in vocabulary: what may appear in a view, and the contract of each element. */

export interface PropSpec {
  type: Type;
  optional?: true;
  /** The value must be a literal from this set. */
  oneOf?: readonly string[];
  /** The value must be written as a literal because the compiler acts on it. */
  literal?: "text" | "integer" | "asset" | "https";
}

export interface ElementSpec {
  props: Record<string, PropSpec>;
  events?: Record<string, Type | null>;
  /** `true`: any content. A list: only these elements. Absent: none. */
  children?: true | readonly string[];
  /** Containers in which this element is allowed; absent means anywhere. */
  within?: readonly string[];
}

const text: PropSpec = { type: TEXT };
const optionalText: PropSpec = { type: TEXT, optional: true };
const optionalFlag: PropSpec = { type: BOOLEAN, optional: true };

export const ELEMENTS: Record<string, ElementSpec> = {
  column: { props: {}, children: true },
  row: { props: {}, children: true },
  grid: { props: {}, children: true },
  region: {
    props: {
      role: { type: TEXT, literal: "text", oneOf: ["navigation", "main", "header", "footer", "aside", "section"] },
      label: optionalText,
    },
    children: true,
  },
  heading: { props: { text, level: { type: NUMBER, literal: "integer" } } },
  text: { props: { value: text } },
  notice: { props: { text, tone: { type: TEXT, literal: "text", oneOf: ["status", "alert"] } } },
  image: { props: { source: { type: TEXT, literal: "asset" }, alt: text } },
  list: { props: { label: optionalText }, children: ["item"] },
  item: { props: {}, children: true, within: ["list"] },
  table: { props: { caption: text }, children: ["tableRow"] },
  tableRow: { props: {}, children: ["tableCell", "tableHeading"], within: ["table"] },
  tableCell: { props: {}, children: true, within: ["tableRow"] },
  tableHeading: { props: { text }, within: ["tableRow"] },
  button: {
    props: { label: text, disabled: optionalFlag, submit: { type: BOOLEAN, optional: true } },
    events: { click: null },
  },
  link: { props: { label: text, to: { type: ROUTE } } },
  externalLink: { props: { label: text, href: { type: TEXT, literal: "https" } } },
  form: { props: { label: text }, events: { submit: null }, children: true },
  field: {
    props: {
      label: text,
      value: text,
      kind: { type: TEXT, literal: "text", optional: true, oneOf: ["text", "email", "password", "search", "tel", "url", "multiline"] },
      error: { type: { k: "optional", of: TEXT }, optional: true },
      disabled: optionalFlag,
    },
    events: { input: TEXT },
  },
  checkbox: { props: { label: text, checked: { type: BOOLEAN }, disabled: optionalFlag }, events: { change: BOOLEAN } },
  // `value`, `options`, `text` and the payload of `change` share one type, resolved by the checker.
  select: { props: { label: text, disabled: optionalFlag }, events: { change: null } },
};

export type StyleKind = "color" | "length" | "number" | "font" | { words: Record<string, string> };

const flex = { start: "flex-start", center: "center", end: "flex-end", stretch: "stretch" };

/** Style property -> accepted value and the CSS it expands to, in canonical output order. */
export const STYLES: Record<string, { kind: StyleKind; css: (value: string) => [string, string][] }> = {
  width: length("width"),
  minWidth: length("min-width"),
  maxWidth: length("max-width"),
  height: length("height"),
  minHeight: length("min-height"),
  maxHeight: length("max-height"),
  padding: length("padding"),
  paddingX: { kind: "length", css: (v) => [["padding-left", v], ["padding-right", v]] },
  paddingY: { kind: "length", css: (v) => [["padding-top", v], ["padding-bottom", v]] },
  gap: length("gap"),
  grow: { kind: "number", css: (v) => [["flex", `${v} 1 0`], ["min-width", "0"]] },
  align: { kind: { words: { ...flex, baseline: "baseline" } }, css: (v) => [["align-items", v]] },
  justify: { kind: { words: { ...flex, between: "space-between" } }, css: (v) => [["justify-content", v]] },
  direction: { kind: { words: { row: "row", column: "column" } }, css: (v) => [["flex-direction", v]] },
  wrap: { kind: { words: { wrap: "wrap", nowrap: "nowrap" } }, css: (v) => [["flex-wrap", v]] },
  columns: { kind: "number", css: (v) => [["grid-template-columns", `repeat(${v}, minmax(0, 1fr))`]] },
  columnMinWidth: { kind: "length", css: (v) => [["grid-template-columns", `repeat(auto-fit, minmax(${v}, 1fr))`]] },
  overflow: { kind: { words: { auto: "auto", hidden: "hidden", visible: "visible" } }, css: (v) => [["overflow", v]] },
  background: color("background-color"),
  color: color("color"),
  border: { kind: "color", css: (v) => [["border", `1px solid ${v}`]] },
  radius: length("border-radius"),
  font: { kind: "font", css: (v) => [["font-family", v]] },
  fontSize: length("font-size"),
  fontWeight: { kind: { words: { normal: "400", medium: "500", semibold: "600", bold: "700" } }, css: (v) => [["font-weight", v]] },
  textAlign: { kind: { words: { start: "start", center: "center", end: "end" } }, css: (v) => [["text-align", v]] },
};

function length(property: string): { kind: StyleKind; css: (v: string) => [string, string][] } {
  return { kind: "length", css: (v) => [[property, v]] };
}
function color(property: string): { kind: StyleKind; css: (v: string) => [string, string][] } {
  return { kind: "color", css: (v) => [[property, v]] };
}

export const TOKEN_CATEGORIES: Record<string, "color" | "length" | "font"> = {
  color: "color",
  space: "length",
  size: "length",
  radius: "length",
  breakpoint: "length",
  font: "font",
};

export const APPLICATION_PROPS = ["id", "version", "axiom", "target", "title", "locale", "network"] as const;
