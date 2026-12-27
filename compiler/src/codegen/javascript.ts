import type { IrArm, IrExpr, IrStatement, IrUnit, IrView, MatchKind } from "../ir.ts";

/**
 * Lowers typed IR to JavaScript. Every generated name carries a prefix (`f_`, `t_`, `r_`, `p_`,
 * `c_`, `_`), so no AXIOM identifier can collide with a JavaScript keyword or global.
 */

const str = (s: string): string => JSON.stringify(s);
const arrow = (params: string[], body: string): string => `(${params.map((p) => `_${p}`).join(", ")}) => ${body}`;

export function expression(e: IrExpr): string {
  switch (e.op) {
    case "literal": return typeof e.value === "number" && e.value < 0 ? `(${e.value})` : JSON.stringify(e.value);
    case "concat": return e.parts.length === 0 ? '""' : `(${typeofText(e.parts[0]!) ? "" : '"" + '}${e.parts.map(expression).join(" + ")})`;
    case "cell": return e.derived ? `D[${str(e.id)}]()` : `S[${str(e.id)}]`;
    case "local": return e.live ? `_${e.name}()` : `_${e.name}`;
    case "list": return `[${e.items.map(expression).join(", ")}]`;
    case "field": return `${expression(e.object)}.${e.name}`;
    case "record": return `({ ${fields(e.fields)} })`;
    case "with": return `({ ...${expression(e.object)}, ${fields(e.fields)} })`;
    case "variant": return e.fields.length === 0 ? str(e.tag) : `({ variant: ${str(e.tag)}, ${fields(e.fields)} })`;
    case "unary": return `(${e.fn}${expression(e.operand)})`;
    case "binary": return `(${expression(e.left)} ${e.fn} ${expression(e.right)})`;
    case "equal":
      return e.structural
        ? `${e.negate ? "!" : ""}$.equal(${expression(e.left)}, ${expression(e.right)})`
        : `(${expression(e.left)} ${e.negate ? "!==" : "==="} ${expression(e.right)})`;
    case "if": return `(${expression(e.test)} ? ${expression(e.then)} : ${expression(e.else)})`;
    case "match": {
      const arms = e.arms.map((arm) => {
        const names = arm.binds.map((b) => `_${b.name}`).join(", ");
        const body = parenthesize(expression(arm.body));
        return arm.binds.length > 0 ? `((${names}) => ${body})(${arm.binds.map((b) => payload("m", b.field)).join(", ")})` : body;
      });
      return `((m) => ${chain(e.on, e.arms, arms)})(${expression(e.subject)})`;
    }
    case "lambda": return arrow([e.param], parenthesize(expression(e.body)));
    case "intrinsic": return e.fn === "urlPart" ? `$.urlPart(${expression(e.args[0]!)})` : `ops.${e.fn}(${e.args.map(expression).join(", ")})`;
    case "call": return `f_${e.fn}(${e.args.map(expression).join(", ")})`;
    case "event": return `t_${e.transition}(${e.args.map(expression).join(", ")})`;
    case "route": return `p_${e.page}(${e.args.map(expression).join(", ")})`;
  }
}

/** Whether `+` with this left operand is certainly string concatenation. */
const typeofText = (e: IrExpr): boolean => e.op === "concat" || (e.op === "literal" && typeof e.value === "string");
const parenthesize = (js: string): string => (js.startsWith("{") ? `(${js})` : js);
const fields = (fs: [string, IrExpr][]): string => fs.map(([k, v]) => `${k}: ${expression(v)}`).join(", ");
const payload = (subject: string, field: string): string => (field === "" ? subject : `${subject}.${field}`);

function test(on: MatchKind, tag: string): string {
  if (on === "optional") return tag === "some" ? "m !== null" : "m === null";
  return `$.tag(m) === ${str(tag)}`;
}

/** Arms are exhaustive, so the last one needs no test. */
function chain(on: MatchKind, arms: IrArm<unknown>[], results: string[]): string {
  return results.reduceRight((rest, result, i) => (i === results.length - 1 ? result : `${test(on, arms[i]!.tag)} ? ${result} : ${rest}`), "");
}

// ---- statements ----

function statements(body: IrStatement[], indent: string): string {
  return body.map((s) => indent + statement(s, indent)).join("\n");
}

function block(body: IrStatement[], indent: string, prologue = ""): string {
  const inner = `${indent}  `;
  const lines = [prologue && inner + prologue, statements(body, inner)].filter((l) => l !== "");
  return lines.length === 0 ? "{}" : `{\n${lines.join("\n")}\n${indent}}`;
}

function statement(s: IrStatement, indent: string): string {
  switch (s.op) {
    case "require": return `if (!${expression(s.test)}) return false;`;
    case "set": return `w[${str(s.cell)}] = ${expression(s.value)};`;
    case "request": return `e.push(["request", r_${s.resource}, [${s.args.map(expression).join(", ")}]]);`;
    case "navigate": return `e.push(["navigate", ${expression(s.to)}]);`;
    case "if": return `if (${expression(s.test)}) ${block(s.then, indent)}${s.else.length > 0 ? ` else ${block(s.else, indent)}` : ""}`;
    case "match": {
      const inner = `${indent}  `;
      const arms = s.arms.map((arm, i) => {
        const names = arm.binds.map((b) => `const _${b.name} = ${payload("m", b.field)};`).join(" ");
        const guard = i === s.arms.length - 1 ? "" : `if (${test(s.on, arm.tag)}) `;
        return guard + block(arm.body, inner, names);
      });
      return `{\n${inner}const m = ${expression(s.subject)};\n${inner}${arms.join(" else ")}\n${indent}}`;
    }
  }
}

// ---- views ----

/** Maps an asset named in source to its published path. */
export type AssetPath = (source: string) => string;

function views(nodes: IrView[], indent: string, asset: AssetPath): string {
  if (nodes.length === 0) return "[]";
  const inner = `${indent}  `;
  return `[\n${nodes.map((n) => `${inner}${view(n, inner, asset)},`).join("\n")}\n${indent}]`;
}

/** Literals are passed as values; anything else as a thunk the runtime re-reads after each update. */
const read = (e: IrExpr): string => (e.op === "literal" ? expression(e) : `() => ${parenthesize(expression(e))}`);

function view(v: IrView, indent: string, asset: AssetPath): string {
  switch (v.op) {
    case "slot": return "...slot";
    case "component": {
      const args = v.args.map(([name, value]) => `${name}: () => ${parenthesize(expression(value))}`).join(", ");
      return `...c_${v.name}({ ${args} }, ${v.children ? views(v.children, indent, asset) : "[]"})`;
    }
    case "if": return `$.branch(() => ${expression(v.test)}, (v) => (v ? 0 : 1), [\n${indent}  () => ${views(v.then, `${indent}  `, asset)},\n${indent}  () => ${views(v.else, `${indent}  `, asset)},\n${indent}])`;
    case "for":
      return `$.each(() => ${expression(v.list)}, (_${v.item}) => ${expression(asPlain(v.key, v.item))}, (_${v.item}) => ${views(v.body, indent, asset)})`;
    case "match": {
      const inner = `${indent}  `;
      const arms = v.arms.map((arm) => {
        const names = arm.binds.map((b) => `const _${b.name} = () => ${payload("m()", b.field)}; `).join("");
        return names === "" ? `${inner}() => ${views(arm.body, inner, asset)}` : `${inner}(m) => { ${names}return ${views(arm.body, inner, asset)}; }`;
      });
      return `$.branch(() => ${expression(v.subject)}, (m) => (${chain(v.on, v.arms, v.arms.map((_, i) => String(i)))}), [\n${arms.join(",\n")},\n${indent}])`;
    }
    case "element": return element(v, indent, asset);
  }
}

/** The key function receives the item itself, not a thunk. */
function asPlain(e: IrExpr, name: string): IrExpr {
  return JSON.parse(JSON.stringify(e), (_, node) => (node?.op === "local" && node.name === name ? { ...node, live: false } : node)) as IrExpr;
}

type ElementView = Extract<IrView, { op: "element" }>;

function element(v: ElementView, indent: string, asset: AssetPath): string {
  const props = new Map(v.props);
  const inner = `${indent}  `;
  const prop = (name: string): string => read(props.get(name)!);
  const literal = (name: string): string => {
    const p = props.get(name);
    return p?.op === "literal" ? String(p.value) : "";
  };
  const event = (name: string, value: string): string => {
    const e = v.events.find((x) => x.event === name);
    if (!e) return "";
    const dom = name;
    return e.param === undefined ? `${dom}: () => ${expression(e.handler)}` : `${dom}: (e) => ((_${e.param}) => ${expression(e.handler)})(${value})`;
  };
  const attributes = (own: Record<string, string>, base = ""): string => {
    const entries = Object.entries({ ...classes(v, base), ...own }).filter(([, js]) => js !== "");
    return entries.length === 0 ? "{}" : `{ ${entries.map(([k, js]) => `${/^\w+$/.test(k) ? k : str(k)}: ${js}`).join(", ")} }`;
  };
  const el = (tag: string, attrs: string, events: string, children: string): string => `$.element(${str(tag)}, ${attrs}, ${events === "" ? "{}" : `{ ${events} }`}, ${children})`;
  const textOf = (name: string): string => `[$.text(${prop(name)})]`;
  const optional = (name: string): string => (props.has(name) ? prop(name) : "");
  const labelled = (own: Record<string, string> = {}): Record<string, string> => ({ ...own, "aria-label": optional("label") });

  switch (v.element) {
    case "column":
    case "row":
    case "grid": return el("div", attributes({}, `ax-${v.element}`), "", views(v.children, indent, asset));
    case "region": {
      const tag = { navigation: "nav", main: "main", header: "header", footer: "footer", aside: "aside", section: "section" }[literal("role")]!;
      return el(tag, attributes(labelled(), "ax-column"), "", views(v.children, indent, asset));
    }
    case "heading": return el(`h${literal("level")}`, attributes({}), "", textOf("text"));
    case "text": return el("p", attributes({}), "", textOf("value"));
    case "notice": return el("p", attributes({ role: str(literal("tone")) }), "", textOf("text"));
    case "image": return el("img", attributes({ src: str(asset(literal("source"))), alt: prop("alt") }), "", "[]");
    case "list": return el("ul", attributes(labelled(), "ax-column"), "", views(v.children, indent, asset));
    case "item": return el("li", attributes({}), "", views(v.children, indent, asset));
    case "table":
      return el("table", attributes({}), "", `[\n${inner}${el("caption", "{}", "", textOf("caption"))},\n${inner}...${views(v.children, inner, asset)},\n${indent}]`);
    case "tableRow": return el("tr", attributes({}), "", views(v.children, indent, asset));
    case "tableCell": return el("td", attributes({}), "", views(v.children, indent, asset));
    case "tableHeading": return el("th", attributes({ scope: str("col") }), "", textOf("text"));
    case "button":
      return el("button", attributes({ type: str(props.get("submit")?.op === "literal" && literal("submit") === "true" ? "submit" : "button"), disabled: optional("disabled") }), event("click", ""), textOf("label"));
    case "link": return `$.link(() => ${expression(props.get("to")!)}, ${attributes({})}, ${textOf("label")})`;
    case "externalLink": return el("a", attributes({ href: str(literal("href")), rel: str("noreferrer") }), "", textOf("label"));
    case "form": return el("form", attributes({ ...labelled(), novalidate: str("") }, "ax-column"), event("submit", ""), views(v.children, indent, asset));
    case "checkbox":
      return el("label", attributes({}, "ax-check"), "", `[${el("input", `{ type: "checkbox", checked: ${prop("checked")}${props.has("disabled") ? `, disabled: ${prop("disabled")}` : ""} }`, event("change", "e.target.checked"), "[]")}, ${el("span", "{}", "", textOf("label"))}]`);
    case "select": {
      const change = v.events[0]!;
      const handler = `(${change.param === undefined ? "" : `_${change.param}`}) => ${expression(change.handler)}`;
      const control = `$.select(${props.has("disabled") ? `{ disabled: ${prop("disabled")} }` : "{}"}, () => ${expression(props.get("options")!)}, ${expression(props.get("text")!)}, () => ${expression(props.get("value")!)}, ${handler})`;
      return el("label", attributes({}, "ax-field"), "", `[${el("span", "{}", "", textOf("label"))}, ${control}]`);
    }
    case "field": {
      const kind = literal("kind") || "text";
      const error = props.get("error");
      const attrs = [
        kind === "multiline" ? "" : `type: ${str(kind)}`,
        `value: ${prop("value")}`,
        props.has("disabled") ? `disabled: ${prop("disabled")}` : "",
        error ? `"aria-invalid": () => ${expression(error)} !== null ? "true" : null, "aria-describedby": id` : "",
      ].filter((a) => a !== "").join(", ");
      const control = el(kind === "multiline" ? "textarea" : "input", `{ ${attrs} }`, event("input", "e.target.value"), "[]");
      const label = el("label", "{}", "", `[${el("span", "{}", "", textOf("label"))}, ${control}]`);
      if (!error) return el("div", attributes({}, "ax-field"), "", `[${label}]`);
      const message = el("p", `{ id, class: "ax-error", "aria-live": "polite" }`, "", `[$.text(() => ${expression(error)} ?? "")]`);
      return `$.withId((id) => ${el("div", attributes({}, "ax-field"), "", `[${label}, ${message}]`)})`;
    }
    default: throw new Error(`no lowering for element '${v.element}'`);
  }
}

function classes(v: ElementView, base: string): Record<string, string> {
  const fixed = [base, v.style?.className ?? ""].filter((c) => c !== "").join(" ");
  if (v.conditional.length === 0) return fixed === "" ? {} : { class: str(fixed) };
  const parts = v.conditional.map((c) => `(${expression(c.test)} ? ${str(` ${c.rule.className}`)} : "")`);
  return { class: `() => ${[str(fixed), ...parts].join(" + ")}` };
}

// ---- units ----

/** JavaScript for one declaration; empty for declarations that produce none. */
export function unitJavaScript(unit: IrUnit, asset: AssetPath): string {
  switch (unit.kind) {
    case "function": return `const f_${unit.name} = ${arrow(unit.params, parenthesize(expression(unit.body)))};\n`;
    case "state":
      return [
        ...unit.cells.map((c) => `S[${str(c.id)}] = ${expression(c.initial)};\n`),
        ...unit.derived.map((d) => `D[${str(d.id)}] = $.derive(() => [${d.reads.map((r) => expression({ op: "cell", ...r })).join(", ")}], () => ${parenthesize(expression(d.value))});\n`),
      ].join("");
    case "resource": {
      const parts = [
        `name: ${str(unit.name)}`, `method: ${str(unit.method.toUpperCase())}`, `url: ${arrow(unit.params, expression(unit.url))}`,
        unit.body && `body: ${arrow(unit.params, parenthesize(expression(unit.body)))}`, `shape: ${JSON.stringify(unit.shape)}`,
        unit.success && `success: ${arrow([unit.success.param], expression(unit.success.handler))}`,
        unit.failure && `failure: ${arrow([unit.failure.param], expression(unit.failure.handler))}`,
      ];
      return `const r_${unit.name} = $.resource({ ${parts.filter(Boolean).join(", ")} });\n`;
    }
    case "transition": return `const t_${unit.name} = $.transition(${str(unit.name)}, ${arrow(unit.params, `(w, e) => ${block(unit.body, "")}`)});\n`;
    case "component": return `const c_${unit.name} = ({ ${unit.params.map((p) => `${p}: _${p}`).join(", ")} }, slot) => ${views(unit.body, "", asset)};\n`;
    case "page": {
      const segments = unit.path.map((s) => ("literal" in s ? str(s.literal) : `$.urlPart(_${s.param})`));
      const path = segments.length === 0 ? '"/"' : `"/" + ${segments.join(' + "/" + ')}`;
      return `const p_${unit.name} = ${arrow(unit.params, path)};\nconst v_${unit.name} = {\n  path: ${JSON.stringify(unit.path)},\n  title: ${arrow(unit.params, expression(unit.title))},\n  enter: ${arrow(unit.params, `[${unit.enter.map(expression).join(", ")}]`)},\n  body: ${arrow(unit.params, views(unit.body, "  ", asset))},\n};\n`;
    }
    default: return "";
  }
}

export const RUNTIME_IMPORT = 'import * as $ from "./runtime.js";\n';

/** Joins fragments. `const` order only matters for state initialisers, which may call functions. */
export function linkJavaScript(units: IrUnit[], fragment: (u: IrUnit) => string): string {
  const order = ["function", "state", "resource", "transition", "component", "page"];
  const ranked = units.filter((u) => order.includes(u.kind)).sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || (a.name < b.name ? -1 : 1));
  const pages = units.filter((u) => u.kind === "page").sort(byPathPrecedence);
  const shapes = Object.fromEntries(units.flatMap((u) => (u.kind === "record" || u.kind === "enum" ? [[u.name, u.shape] as const] : [])).sort(([a], [b]) => (a < b ? -1 : 1)));
  return `${RUNTIME_IMPORT}const { state: S, ops } = $;\nconst D = {};\n${ranked.map(fragment).join("")}$.start({ pages: [${pages.map((p) => `v_${p.name}`).join(", ")}], shapes: ${JSON.stringify(shapes)} });\n`;
}

/** Literal segments win over parameters, compared left to right. */
function byPathPrecedence(a: Extract<IrUnit, { kind: "page" }>, b: Extract<IrUnit, { kind: "page" }>): number {
  const rank = (p: typeof a) => p.path.map((s) => ("literal" in s ? `0${s.literal}` : "1")).join("/");
  return rank(a) < rank(b) ? -1 : 1;
}
