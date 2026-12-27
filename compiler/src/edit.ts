import { posix } from "node:path";
import type { Decl, Expr } from "./ast.ts";
import { declAddress } from "./ast.ts";
import { STYLES } from "./catalog.ts";
import type { Diagnostic, Span } from "./diagnostics.ts";
import { type GraphDiff, type Location, dependents, diffGraphs, unitAddress } from "./graph.ts";
import { semanticHash } from "./hash.ts";
import { SyntaxFailure } from "./lexer.ts";
import { type Parser, parseFragment } from "./parser.ts";
import { printExpr } from "./printer.ts";
import type { Compilation, Input, Session } from "./session.ts";

/** One structured change. Values are AXIOM source fragments; see architecture/AI-AUTHORING-PROTOCOL.md. */
export type Change =
  | { op: "set"; target: string; property: string; expect?: string; value: string }
  | { op: "insert"; parent: string; at?: "first" | "last" | { before: string }; source: string }
  | { op: "replace"; target: string; source: string }
  | { op: "remove"; target: string }
  | { op: "declare"; module: string; source: string };

export interface EditRequest {
  /** Graph hash the author was looking at; the edit is refused if the program has moved on. */
  base: string;
  changes: Change[];
}

export interface EditResult {
  ok: boolean;
  /** Set when the request itself could not be applied; no change was made. */
  rejection?: { code: string; change?: number; message: string; expected?: string; actual?: string };
  /** Compiler diagnostics for the program as it would be after the edit. */
  diagnostics: Diagnostic[];
  graphHash?: string;
  buildId?: string;
  diff?: GraphDiff;
  /** Nodes outside the edit that depend on a changed node. */
  affected?: string[];
  /** Output files whose content differs. */
  outputs?: string[];
  /** New text of each modified module. */
  sources: Map<string, string>;
  compilation?: Compilation;
}

class Rejection extends Error {
  code: string;
  expected: string | undefined;
  actual: string | undefined;
  constructor(code: string, message: string, expected?: string, actual?: string) {
    super(message);
    this.code = code;
    this.expected = expected;
    this.actual = actual;
  }
}

/**
 * Applies changes in order to an in-memory copy, then compiles the result. The outcome is all or
 * nothing: sources are returned only if the edited program is valid. Nothing is written here.
 */
export function applyEdit(session: Session, input: Input, request: EditRequest): EditResult {
  const reject = (code: string, message: string, extra: object = {}): EditResult => ({ ok: false, rejection: { code, message, ...extra }, diagnostics: [], sources: new Map() });
  const before = session.compile(input);
  if (!before.graph || !before.ok) return { ...reject("AXM7001", "the program does not compile; repair it before editing semantically"), diagnostics: before.diagnostics };
  if (request.base !== before.graph.hash) return reject("AXM7002", "the program changed since it was read", { expected: request.base, actual: before.graph.hash });

  const edited = new Map<string, string>();
  const view: Input = { ...input, readSource: (path) => edited.get(path) ?? input.readSource(path) };
  let current = before;
  for (const [index, change] of request.changes.entries()) {
    try {
      const { module, span, text } = locate(change, current);
      const source = current.sources.get(module)!;
      edited.set(module, source.slice(0, span.start) + text + source.slice(span.end));
    } catch (e) {
      if (e instanceof Rejection) return reject(e.code, e.message, { change: index, ...(e.expected !== undefined && { expected: e.expected }), ...(e.actual !== undefined && { actual: e.actual }) });
      if (e instanceof SyntaxFailure) return reject("AXM7003", `change is not valid AXIOM: ${e.message}`, { change: index, ...(e.actual !== undefined && { actual: e.actual }) });
      throw e;
    }
    // Later changes address the program as edited so far, which may be temporarily ill-typed.
    current = session.compile(view);
    if (!current.graph) return { ...reject("AXM7004", "the program is no longer well-formed after this change", { change: index }), diagnostics: current.diagnostics };
  }
  // Declaration names are unique, so imports follow from the edit and need no changes of their own.
  for (let pass = 0; pass < MAX_IMPORT_PASSES && updateImports(current, edited); pass++) current = session.compile(view);
  if (!current.ok || !current.graph) return { ...reject("AXM7005", "the edited program is not valid"), diagnostics: current.diagnostics };

  const diff = diffGraphs(before.graph, current.graph!);
  const touched = [...diff.added, ...diff.removed, ...diff.changed];
  const affected = new Set([...touched.flatMap((a) => dependents(current.graph!, a)), ...diff.removed.flatMap((a) => dependents(before.graph!, a))]);
  for (const a of touched) affected.delete(a);
  const outputs = [...current.files].filter(([path, data]) => !sameBytes(before.files.get(path), data)).map(([path]) => path);
  return {
    ok: true, diagnostics: current.diagnostics, graphHash: current.graph!.hash, buildId: current.manifest!.buildId,
    diff, affected: [...affected].sort(), outputs, sources: edited, compilation: current,
  };
}

/** Fixing imports can reveal further uses, in units that were not checked before. */
const MAX_IMPORT_PASSES = 5;

/** Imports names that are used but not imported and drops imports of names that no longer exist. */
function updateImports(c: Compilation, edited: Map<string, string>): boolean {
  const needed = new Map<string, Set<string>>();
  for (const d of c.diagnostics) {
    const name = d.code === "AXM2002" ? /^'(\w+)'/.exec(d.message)?.[1] : undefined;
    if (name !== undefined) needed.set(d.file, (needed.get(d.file) ?? new Set()).add(name));
  }
  const owner = new Map(c.modules.flatMap((m) => m.decls.map((d) => [d.name, m.path] as const)));
  let changed = false;
  for (const module of c.modules) {
    const add = needed.get(module.path) ?? new Set<string>();
    const stale = module.imports.some((i) => i.names.some((n) => !owner.has(n.text)));
    if (add.size === 0 && !stale) continue;
    changed = true;
    let text = c.sources.get(module.path)!;
    for (const i of [...module.imports].reverse()) {
      const kept = i.names.map((n) => n.text).filter((n) => owner.has(n));
      const target = posix.normalize(posix.join(posix.dirname(module.path), i.path));
      for (const n of [...add]) if (owner.get(n) === target && add.delete(n)) kept.push(n);
      if (kept.length === i.names.length) continue;
      const end = kept.length === 0 && text[i.span.end] === "\n" ? i.span.end + 1 : i.span.end;
      text = text.slice(0, i.span.start) + (kept.length === 0 ? "" : `import { ${kept.join(", ")} } from "${i.path}"`) + text.slice(end);
    }
    const added = Map.groupBy([...add], (n) => owner.get(n)!);
    const lines = [...added].sort(([a], [b]) => (a < b ? -1 : 1)).map(([from, names]) => {
      const path = posix.relative(posix.dirname(module.path), from);
      return `import { ${names.sort().join(", ")} } from "${path.startsWith("../") ? path : `./${path}`}"\n`;
    });
    edited.set(module.path, lines.join("") + text);
  }
  return changed;
}

function sameBytes(a: string | Uint8Array | undefined, b: string | Uint8Array): boolean {
  return a === b || (a !== undefined && typeof a !== "string" && typeof b !== "string" && Buffer.compare(a, b) === 0);
}

interface Splice {
  module: string;
  span: Span;
  text: string;
}

function locate(change: Change, c: Compilation): Splice {
  const find = (address: string): Location => {
    const l = c.locations.get(address);
    if (!l || l.module.startsWith("axiom:")) throw new Rejection("AXM7010", `no node at '${address}'`);
    return l;
  };
  switch (change.op) {
    case "set": return set(change, find(change.target));
    case "remove": {
      const l = find(change.target);
      return { module: l.module, span: l.span, text: "" };
    }
    case "replace": {
      const l = find(change.target);
      parseLike(change.target, change.source);
      return { module: l.module, span: l.span, text: change.source };
    }
    case "insert": return insert(change, find(change.parent), find);
    case "declare": {
      const source = c.sources.get(change.module);
      if (source === undefined || change.module.startsWith("axiom:")) throw new Rejection("AXM7010", `no module '${change.module}'`);
      parseFragment(change.source, (p) => p.decl());
      return { module: change.module, span: { start: source.length, end: source.length }, text: `${source.endsWith("\n") ? "" : "\n"}\n${change.source.trim()}\n` };
    }
    default: throw new Rejection("AXM7012", `unknown operation '${(change as { op: string }).op}'`, "set, insert, replace, remove, declare");
  }
}

/** Checks that a replacement has the syntactic category of the node it replaces. */
function parseLike(address: string, source: string): void {
  if (unitAddress(address) === address) {
    const decl = parseFragment(source, (p: Parser): Decl => p.decl());
    if (declAddress(decl) !== address) throw new Rejection("AXM7013", "a replacement declaration keeps its kind and name", address, declAddress(decl));
  } else if (/^(page|component)\./.test(address)) parseFragment(source, (p) => p.viewNode());
  else {
    const wrapper = unitAddress(address).replace(".", " ");
    parseFragment(`${wrapper} { ${source} }`, (p) => p.decl());
  }
}

function set(change: Extract<Change, { op: "set" }>, l: Location): Splice {
  parseFragment(change.value, (p) => p.expr());
  const span = l.props.get(change.property);
  if (span) {
    if (change.expect !== undefined) {
      const expected = parseFragment(change.expect, (p): Expr => p.expr());
      const actual = l.values?.get(change.property);
      if (actual && semanticHash(expected) !== semanticHash(actual)) throw new Rejection("AXM7014", `'${change.property}' has a different value`, printExpr(expected), printExpr(actual));
    }
    return { module: l.module, span, text: change.value };
  }
  if (change.expect !== undefined) throw new Rejection("AXM7014", `'${change.property}' is not set`, change.expect, "no value");
  const element = l.element;
  const known = [...l.props.keys()].join(", ") || "no properties";
  if (!element) throw new Rejection("AXM7015", `'${change.target}' has no property '${change.property}'`, known);

  const style = /^style\.(\w+)$/.exec(change.property)?.[1];
  if (style !== undefined && Object.hasOwn(STYLES, style)) {
    const block = element.body.find((n) => n.kind === "style" && n.variant.kind === "base");
    if (block) return { module: l.module, span: { start: block.span.end - 1, end: block.span.end - 1 }, text: ` ${style}: ${change.value} ` };
    const text = `style { ${style}: ${change.value} }`;
    if (element.bodySpan) return { module: l.module, span: { start: element.bodySpan.start + 1, end: element.bodySpan.start + 1 }, text: ` ${text}` };
    return { module: l.module, span: { start: element.span.end, end: element.span.end }, text: ` { ${text} }` };
  }
  if (!/^\w+$/.test(change.property)) throw new Rejection("AXM7015", `'${change.target}' has no property '${change.property}'`, known);
  const text = `${change.property}: ${change.value}`;
  const last = element.args.at(-1);
  if (last) return { module: l.module, span: { start: last.span.end, end: last.span.end }, text: `, ${text}` };
  if (element.argsAt === undefined) return { module: l.module, span: { start: element.headEnd, end: element.headEnd }, text: `(${text})` };
  return { module: l.module, span: { start: element.argsAt, end: element.argsAt }, text };
}

function insert(change: Extract<Change, { op: "insert" }>, l: Location, find: (a: string) => Location): Splice {
  parseFragment(change.source, (p) => p.viewNode());
  const at = change.at ?? "last";
  if (typeof at === "object") {
    const sibling = find(at.before);
    if (sibling.parent !== change.parent) throw new Rejection("AXM7016", `'${at.before}' is not a child of '${change.parent}'`);
    return { module: sibling.module, span: { start: sibling.span.start, end: sibling.span.start }, text: `${change.source.trim()}\n` };
  }
  if (!l.bodySpan) {
    if (!l.element) throw new Rejection("AXM7017", `'${change.parent}' cannot contain nodes`, "a page, a component or an element");
    return { module: l.module, span: { start: l.span.end, end: l.span.end }, text: ` {\n${change.source.trim()}\n}` };
  }
  if (at === "first") {
    const start = l.contentStart ?? l.bodySpan.start + 1;
    return { module: l.module, span: { start, end: start }, text: `\n${change.source.trim()}\n` };
  }
  const end = l.bodySpan.end - 1;
  return { module: l.module, span: { start: end, end }, text: `${change.source.trim()}\n` };
}
