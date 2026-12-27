import type { Arg, Arm, Decl, DeclOf, ElementNode, Expr, Module, Param, Statement, TypeRef, ViewNode } from "./ast.ts";
import { declAddress, walkView } from "./ast.ts";
import { APPLICATION_PROPS, ELEMENTS, STYLES, type StyleKind, TOKEN_CATEGORIES } from "./catalog.ts";
import { type Diagnostic, type DiagnosticDetail, type Span, didYouMean, makeDiagnostic } from "./diagnostics.ts";
import { canonical, sha256 } from "./hash.ts";
import { type IrArm, type IrExpr, type IrStatement, type IrUnit, type IrView, type MatchKind, type StyleRule, shapeOf } from "./ir.ts";
import { type SymbolTable, hasSlot, routeOf } from "./symbols.ts";
import { BOOLEAN, ERROR, EVENT, NEVER, NUMBER, ROUTE, TEXT, type Type, assignable, isData, join, showType } from "./types.ts";
import { LANGUAGE_VERSION } from "./version.ts";

export type EdgeKind = "reads" | "writes" | "calls" | "dispatches" | "requests" | "navigates" | "renders" | "uses-type" | "uses-token";

export interface Edge {
  from: string;
  to: string;
  kind: EdgeKind;
}

export interface UnitResult {
  unit: IrUnit | undefined;
  diagnostics: Diagnostic[];
  edges: Edge[];
  /** Interfaces consulted, for revalidation. */
  dependencies: string[];
}

interface Typed {
  type: Type;
  ir: IrExpr;
}
interface Local {
  type: Type;
  live: boolean;
}
type Locals = ReadonlyMap<string, Local>;

interface Scope {
  locals: Locals;
  /** When set, application state may not be read here; the text says why. */
  pure?: string;
}

interface Surface {
  color: string | undefined;
  background: string | undefined;
}

const NOTHING: IrExpr = { op: "literal", value: null };
const INVALID: Typed = { type: ERROR, ir: NOTHING };
const NO_LOCALS: Locals = new Map();
/** Containers that are not elements. `component` defers placement checks to the call site. */
const ANYWHERE = "content";
const COMPONENT_ROOT = "component";

/** Resolves, type-checks and lowers one declaration. */
export function checkUnit(decl: Decl, module: Module, text: string, symbols: SymbolTable): UnitResult {
  return new Checker(decl, module, text, symbols).run();
}

class Checker {
  private decl: Decl;
  private module: Module;
  private text: string;
  private symbols: SymbolTable;
  private diagnostics: Diagnostic[] = [];
  private edges = new Map<string, Edge>();
  private dependencies = new Set<string>();
  private address: string;
  private visible: Set<string>;
  private reads = new Map<string, boolean>();
  private viewAddresses = new Map<ViewNode, string>();

  constructor(decl: Decl, module: Module, text: string, symbols: SymbolTable) {
    this.decl = decl;
    this.module = module;
    this.text = text;
    this.symbols = symbols;
    this.address = declAddress(decl);
    this.visible = new Set([...module.decls.map((d) => d.name), ...module.imports.flatMap((i) => i.names.map((n) => n.text))]);
  }

  run(): UnitResult {
    const unit = this.unit();
    const failed = this.diagnostics.some((d) => d.severity === "error");
    return {
      unit: failed ? undefined : unit,
      diagnostics: this.diagnostics,
      edges: [...this.edges].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, edge]) => edge),
      dependencies: [...this.dependencies].sort(),
    };
  }

  // ---- reporting and lookup ----

  private report(span: Span, code: string, message: string, detail?: DiagnosticDetail, severity?: "warning"): void {
    this.diagnostics.push(makeDiagnostic(this.module.path, this.text, span, code, message, detail, severity));
  }
  private fail(span: Span, code: string, message: string, detail?: DiagnosticDetail): Typed {
    this.report(span, code, message, detail);
    return INVALID;
  }
  private edge(kind: EdgeKind, to: string): void {
    const edge = { from: this.address, to, kind };
    this.edges.set(`${edge.from} ${kind} ${to}`, edge);
  }
  private at<T>(address: string, action: () => T): T {
    const previous = this.address;
    this.address = address;
    try {
      return action();
    } finally {
      this.address = previous;
    }
  }

  /** Finds a declaration by name, reporting unknown and unimported names. */
  private find(name: string, span: Span, what: string, kinds?: readonly Decl["kind"][]): Decl | undefined {
    const symbol = this.symbols.byName.get(name);
    if (!symbol) {
      const candidates = [...this.symbols.byName.values()].filter((s) => !kinds || kinds.includes(s.decl.kind)).map((s) => s.decl.name);
      this.report(span, "AXM2001", `unknown ${what} '${name}'`, { suggestion: didYouMean(name, candidates) });
      return undefined;
    }
    this.dependencies.add(name);
    if (!this.visible.has(name) && symbol.module.path !== PRELUDE_PATH) {
      this.report(span, "AXM2002", `'${name}' is not imported`, { suggestion: `import { ${name} } from the module '${symbol.module.path}'` });
      return undefined;
    }
    if (kinds && !kinds.includes(symbol.decl.kind)) {
      this.report(span, "AXM2003", `'${name}' is not a ${what}`, { expected: kinds.join(" or "), actual: symbol.decl.kind });
      return undefined;
    }
    return symbol.decl;
  }

  private type(ref: TypeRef): Type {
    const simple: Record<string, Type> = { Text: TEXT, Number: NUMBER, Boolean: BOOLEAN, Event: EVENT, Route: ROUTE };
    const generic: Record<string, "list" | "optional" | "remote"> = { List: "list", Optional: "optional", Remote: "remote" };
    if (Object.hasOwn(generic, ref.name)) {
      if (ref.args.length !== 1) {
        this.report(ref.span, "AXM3001", `${ref.name} takes one type argument`, { expected: "1", actual: String(ref.args.length) });
        return ERROR;
      }
      const type: Type = { k: generic[ref.name]!, of: this.type(ref.args[0]!) };
      return this.checkOptional(type, ref.span);
    }
    if (ref.args.length > 0) this.report(ref.span, "AXM3001", `${ref.name} takes no type arguments`);
    if (Object.hasOwn(simple, ref.name)) return simple[ref.name]!;
    const symbol = this.symbols.byName.get(ref.name);
    if (!symbol || (symbol.decl.kind !== "record" && symbol.decl.kind !== "enum")) {
      const names = [...this.symbols.byName.values()].filter((s) => s.decl.kind === "record" || s.decl.kind === "enum").map((s) => s.decl.name);
      this.report(ref.span, "AXM2001", `unknown type '${ref.name}'`, { suggestion: didYouMean(ref.name, [...Object.keys(simple), ...Object.keys(generic), ...names]) });
      return ERROR;
    }
    const decl = this.find(ref.name, ref.span, "type", ["record", "enum"]);
    if (!decl) return ERROR;
    this.edge("uses-type", declAddress(decl));
    return { k: decl.kind as "record" | "enum", name: decl.name };
  }

  /** `Optional<Optional<T>>` has no distinct runtime representation, so it is not a type. */
  private checkOptional(type: Type, span: Span): Type {
    if (type.k !== "optional" || type.of.k !== "optional") return type;
    this.report(span, "AXM3002", "Optional values cannot be nested", { expected: showType(type.of), actual: showType(type) });
    return ERROR;
  }

  private dataType(ref: TypeRef, where: string): Type {
    const type = this.type(ref);
    if (!isData(type)) {
      this.report(ref.span, "AXM3003", `${where} must have a data type`, { expected: "Text, Number, Boolean, List, Optional, a record or an enum", actual: showType(type) });
      return ERROR;
    }
    return type;
  }

  private bind(locals: Locals, entries: { name: string; type: Type; span: Span }[], live: boolean): Locals {
    const next = new Map(locals);
    for (const e of entries) {
      if (e.name === "_") continue;
      if (next.has(e.name)) this.report(e.span, "AXM2004", `'${e.name}' is already bound here`, { suggestion: "choose a different name" });
      next.set(e.name, { type: e.type, live });
    }
    return next;
  }
  private params(params: Param[], live: boolean, where?: string): Locals {
    return this.bind(NO_LOCALS, params.map((p) => ({ name: p.name, span: p.span, type: where ? this.dataType(p.type, where) : this.type(p.type) })), live);
  }
  private unique(items: { name: string; span: Span }[], what: string): void {
    const seen = new Set<string>();
    for (const item of items) {
      if (seen.has(item.name)) this.report(item.span, "AXM2004", `duplicate ${what} '${item.name}'`);
      seen.add(item.name);
    }
  }

  // ---- declarations ----

  private unit(): IrUnit | undefined {
    const decl = this.decl;
    switch (decl.kind) {
      case "application": return this.application(decl);
      case "design": return this.design(decl);
      case "record": {
        this.unique(decl.fields, "field");
        const record = decl.fields.map((f) => [f.name, this.dataType(f.type, "a record field")] as const);
        if (this.hasErrors()) return undefined;
        return { kind: "record", name: decl.name, shape: { record: Object.fromEntries(record.map(([n, t]) => [n, shapeOf(t)])) } };
      }
      case "enum": {
        this.unique(decl.variants, "variant");
        if (decl.variants.length === 0) this.report(decl.nameSpan, "AXM3004", "an enum needs at least one variant");
        const variants = decl.variants.map((v) => {
          this.unique(v.fields, "field");
          for (const f of v.fields) {
            if (f.name === "variant") this.report(f.span, "AXM2005", "'variant' is reserved for the enum's JSON tag");
          }
          return [v.name, v.fields.map((f) => [f.name, this.dataType(f.type, "an enum field")] as const)] as const;
        });
        if (this.hasErrors()) return undefined;
        return {
          kind: "enum", name: decl.name,
          shape: { enum: Object.fromEntries(variants.map(([n, fields]) => [n, Object.fromEntries(fields.map(([f, t]) => [f, shapeOf(t)]))])) },
        };
      }
      case "function": {
        const locals = this.params(decl.params, false);
        const body = this.expect(decl.body, this.type(decl.result), { locals, pure: "a function depends only on its parameters" });
        return { kind: "function", name: decl.name, params: decl.params.map((p) => p.name), body };
      }
      case "state": return this.state(decl);
      case "resource": return this.resource(decl);
      case "transition": {
        const locals = this.params(decl.params, false);
        const body = this.statements(decl.body, { locals }, new Set());
        return { kind: "transition", name: decl.name, params: decl.params.map((p) => p.name), body };
      }
      case "component": {
        const locals = this.params(decl.params, true);
        const body = this.viewRoot(decl.body, decl.name, "component", { locals }, COMPONENT_ROOT, { color: undefined, background: undefined });
        return { kind: "component", name: decl.name, params: decl.params.map((p) => p.name), body };
      }
      case "page": return this.page(decl);
    }
  }

  private hasErrors(): boolean {
    return this.diagnostics.some((d) => d.severity === "error");
  }

  private application(decl: DeclOf<"application">): IrUnit | undefined {
    this.unique(decl.props.map((p) => ({ name: p.name!, span: p.span })), "property");
    for (const p of decl.props) {
      if (!(APPLICATION_PROPS as readonly string[]).includes(p.name!)) {
        this.report(p.span, "AXM2006", `unknown application property '${p.name}'`, { expected: APPLICATION_PROPS.join(", "), suggestion: didYouMean(p.name!, APPLICATION_PROPS) });
      }
    }
    const required = (name: string): Expr | undefined => {
      const value = decl.props.find((p) => p.name === name)?.value;
      if (!value) this.report(decl.nameSpan, "AXM2007", `application is missing '${name}'`, { expected: `${name}: …` });
      return value;
    };
    const string = (name: string, pattern: RegExp, expected: string): string => {
      const value = required(name);
      if (!value) return "";
      const literal = literalText(value);
      if (literal === undefined || !pattern.test(literal)) this.report(value.span, "AXM2008", `invalid ${name}`, { expected, ...(literal !== undefined && { actual: JSON.stringify(literal) }) });
      return literal ?? "";
    };
    const id = string("id", /^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)*$/, 'a dotted lowercase identifier such as "example.console"');
    const version = string("version", /^\d+\.\d+\.\d+$/, 'a version such as "1.0.0"');
    const title = string("title", /\S/, "a non-empty title");
    const locale = string("locale", /^[a-zA-Z]{2,3}(-[A-Za-z0-9]{2,8})*$/, 'a language tag such as "en" or "pt-BR"');
    string("axiom", new RegExp(`^${LANGUAGE_VERSION.replaceAll(".", "\\.")}$`), `"${LANGUAGE_VERSION}", the language version this compiler implements`);
    const target = required("target");
    if (target && !(target.kind === "name" && target.name === "browser")) this.report(target.span, "AXM2008", "invalid target", { expected: "browser" });
    const network: string[] = [];
    const list = decl.props.find((p) => p.name === "network")?.value;
    if (list) {
      for (const item of list.kind === "list" ? list.items : [list]) {
        const origin = literalText(item);
        if (origin === undefined || (origin !== "self" && originOf(`${origin}/`) !== origin)) {
          this.report(item.span, "AXM2008", "invalid network capability", { expected: '"self" or an origin such as "https://api.example.com"' });
        } else network.push(origin);
      }
    }
    return { kind: "application", name: decl.name, id, version, title, locale, network: [...new Set(network)].sort() };
  }

  private design(decl: DeclOf<"design">): IrUnit {
    this.unique(decl.tokens.map((t) => ({ name: `${t.category}.${t.name}`, span: t.span })), "token");
    const tokens = decl.tokens.map((t) => {
      const kind = Object.hasOwn(TOKEN_CATEGORIES, t.category) ? TOKEN_CATEGORIES[t.category] : undefined;
      if (!kind) {
        this.report(t.span, "AXM4001", `unknown token category '${t.category}'`, { expected: Object.keys(TOKEN_CATEGORIES).join(", "), suggestion: didYouMean(t.category, Object.keys(TOKEN_CATEGORIES)) });
        return { category: t.category, name: t.name, css: "" };
      }
      let css: string | undefined;
      if (kind === "color" && t.value.kind === "color") css = t.value.value;
      if (kind === "length" && t.value.kind === "dimension") css = `${t.value.value}${t.value.unit}`;
      if (kind === "font") {
        const family = literalText(t.value);
        if (family !== undefined && /^[A-Za-z0-9 ,-]+$/.test(family)) css = family.split(",").map((f) => fontName(f.trim())).join(", ");
      }
      if (css === undefined) {
        const expected = { color: "a color such as #2563EB", length: "a dimension such as 4px", font: 'font family names such as "Inter, sans-serif"' }[kind];
        this.report(t.value.span, "AXM4002", `invalid value for ${t.category} token '${t.name}'`, { expected });
      }
      return { category: t.category, name: t.name, css: css ?? "" };
    });
    tokens.sort((a, b) => (`${a.category}.${a.name}` < `${b.category}.${b.name}` ? -1 : 1));
    return { kind: "design", name: "design", tokens };
  }

  private state(decl: DeclOf<"state">): IrUnit {
    this.unique(decl.fields, "state field");
    const cells: Extract<IrUnit, { kind: "state" }>["cells"] = [];
    const derived: Extract<IrUnit, { kind: "state" }>["derived"] = [];
    for (const f of decl.fields) {
      this.at(`state.${decl.name}.${f.name}`, () => {
        const id = `${decl.name}.${f.name}`;
        const type = this.dataType(f.type, "a state field");
        if (f.derived) {
          this.reads = new Map();
          const value = this.expect(f.value, type, { locals: NO_LOCALS });
          const reads = [...this.reads].map(([cell, d]) => ({ id: cell, derived: d }));
          derived.push({ id, value, reads: reads.sort((a, b) => (a.id < b.id ? -1 : 1)) });
        } else {
          const initial = this.expect(f.value, type, { locals: NO_LOCALS, pure: "an initial value is a constant; use 'derive' for computed state" });
          cells.push({ id, initial });
        }
      });
    }
    return { kind: "state", name: decl.name, cells, derived };
  }

  private resource(decl: DeclOf<"resource">): IrUnit | undefined {
    const type = this.dataType(decl.type, "a resource");
    const locals = this.params(decl.params, false, "a resource parameter");
    const scope: Scope = { locals, pure: "a resource depends only on its parameters" };
    const url = this.url(decl.url, scope);
    let body: IrExpr | undefined;
    if (decl.body) {
      if (decl.method === "get") this.report(decl.body.span, "AXM3005", "a GET request has no body", { suggestion: "use 'post', or put the value in the URL" });
      const b = this.infer(decl.body, scope);
      if (!isData(b.type)) this.report(decl.body.span, "AXM3003", "a request body must have a data type", { actual: showType(b.type) });
      body = b.ir;
    }
    const outcome = (clause: { param: string; handler: Expr } | undefined, payload: Type) => {
      if (!clause) return undefined;
      const inner = this.bind(NO_LOCALS, [{ name: clause.param, type: payload, span: clause.handler.span }], false);
      return { param: clause.param, handler: this.expect(clause.handler, EVENT, { locals: inner }) };
    };
    this.dependencies.add("RequestError");
    const success = outcome(decl.success, type);
    const failure = outcome(decl.failure, { k: "enum", name: "RequestError" });
    if (this.hasErrors()) return undefined;
    return {
      kind: "resource", name: decl.name, params: decl.params.map((p) => p.name), method: decl.method, url, shape: shapeOf(type),
      ...(body && { body }), ...(success && { success }), ...(failure && { failure }),
    };
  }

  /** The origin of a request must be a literal, so the network capability is decidable at compile time. */
  private url(e: Expr, scope: Scope): IrExpr {
    if (e.kind !== "text") return NOTHING;
    const head = typeof e.parts[0] === "string" ? e.parts[0] : "";
    const origin = /^\/(?!\/)/.test(head) ? "self" : originOf(head);
    if (origin === undefined || /[\s\\]/.test(head)) {
      this.report(e.span, "AXM3006", "the origin of a request URL must be literal", { expected: '"/path…" or "https://host/path…"' });
    } else {
      this.dependencies.add("application.network");
      const network = this.symbols.application?.props.find((p) => p.name === "network")?.value;
      const granted = (network?.kind === "list" ? network.items : network ? [network] : []).map(literalText);
      if (!granted.includes(origin)) {
        this.report(e.span, "AXM3007", `network access to ${origin === "self" ? "the application's own origin" : origin} is not granted`, {
          expected: granted.length > 0 ? granted.join(", ") : "no network access", actual: origin,
          suggestion: `add "${origin}" to the application's 'network' list`,
        });
      }
    }
    return {
      op: "concat",
      parts: e.parts.map((p): IrExpr => (typeof p === "string" ? { op: "literal", value: p } : { op: "intrinsic", fn: "urlPart", args: [this.interpolated(p, scope)] })),
    };
  }

  private page(decl: DeclOf<"page">): IrUnit {
    this.dependencies.add("design");
    const route = routeOf(decl.path);
    if (route.error) this.report(decl.path.span, "AXM2010", "invalid route path", { expected: route.error });
    const names = route.segments.flatMap((s) => ("param" in s ? [{ name: s.param, type: TEXT, span: decl.path.span }] : []));
    const scope: Scope = { locals: this.bind(NO_LOCALS, names, false) };
    return {
      kind: "page", name: decl.name, path: route.segments, params: names.map((n) => n.name),
      title: this.expect(decl.title, TEXT, scope),
      enter: decl.enter.map((e) => this.expect(e, EVENT, scope)),
      body: this.viewRoot(decl.body, decl.name, "page", scope, ANYWHERE, { color: "#000000", background: "#FFFFFF" }),
    };
  }

  // ---- statements ----

  /** `assigned` holds the fields already set on this path; a second `set` would make order matter. */
  private statements(body: Statement[], scope: Scope, assigned: Set<string>): IrStatement[] {
    return body.map((s): IrStatement => {
      switch (s.kind) {
        case "require":
          return { op: "require", test: this.expect(s.test, BOOLEAN, scope) };
        case "set": {
          const id = `${s.state}.${s.field}`;
          const target = this.stateField(s.state, s.field, s.span);
          if (assigned.has(id)) {
            this.report(s.span, "AXM3010", `'${id}' is set twice on one path`, { suggestion: "all assignments of a transition apply at once; combine them into one" });
          }
          assigned.add(id);
          if (!target) {
            this.infer(s.value, scope);
            return { op: "set", cell: id, value: NOTHING };
          }
          if (target.derived) this.report(s.span, "AXM3011", `'${id}' is derived and cannot be set`, { suggestion: "set the state it is derived from" });
          this.edge("writes", `state.${id}`);
          return { op: "set", cell: id, value: this.expect(s.value, target.type, scope) };
        }
        case "request": {
          const r = this.find(s.resource, s.span, "resource", ["resource"]) as DeclOf<"resource"> | undefined;
          if (!r) return { op: "request", resource: s.resource, args: [] };
          this.edge("requests", declAddress(r));
          return { op: "request", resource: s.resource, args: this.args(r.params, s.args, s.span, `resource '${r.name}'`, scope) };
        }
        case "navigate":
          return { op: "navigate", to: this.expect(s.to, ROUTE, scope) };
        case "if": {
          const test = this.expect(s.test, BOOLEAN, scope);
          const a = new Set(assigned);
          const b = new Set(assigned);
          const then = this.statements(s.then, scope, a);
          const otherwise = this.statements(s.else, scope, b);
          for (const id of [...a, ...b]) assigned.add(id);
          return { op: "if", test, then, else: otherwise };
        }
        case "match": {
          const paths: Set<string>[] = [];
          const m = this.match(s.subject, s.arms, scope, false, (body2, inner) => {
            const path = new Set(assigned);
            paths.push(path);
            return this.statements(body2, inner, path);
          });
          for (const id of paths.flatMap((p) => [...p])) assigned.add(id);
          return { op: "match", ...m };
        }
      }
    });
  }

  private stateField(state: string, field: string, span: Span): { type: Type; derived: boolean } | undefined {
    const decl = this.find(state, span, "state", ["state"]) as DeclOf<"state"> | undefined;
    if (!decl) return undefined;
    this.dependencies.delete(state); // the field is the interface consulted, not the whole declaration
    this.dependencies.add(`${state}.${field}`);
    const f = decl.fields.find((x) => x.name === field);
    if (!f) {
      this.report(span, "AXM2001", `state '${state}' has no field '${field}'`, { suggestion: didYouMean(field, decl.fields.map((x) => x.name)) });
      return undefined;
    }
    // The field's own type was checked, with imports, where it was declared.
    return { type: this.foreignType(f.type), derived: f.derived };
  }

  /** Resolves a type written in another declaration, without requiring its names to be imported here. */
  private foreignType(ref: TypeRef): Type {
    const generic: Record<string, "list" | "optional" | "remote"> = { List: "list", Optional: "optional", Remote: "remote" };
    if (Object.hasOwn(generic, ref.name)) return ref.args[0] ? { k: generic[ref.name]!, of: this.foreignType(ref.args[0]) } : ERROR;
    const simple: Record<string, Type> = { Text: TEXT, Number: NUMBER, Boolean: BOOLEAN, Event: EVENT, Route: ROUTE };
    if (Object.hasOwn(simple, ref.name)) return simple[ref.name]!;
    const decl = this.symbols.byName.get(ref.name)?.decl;
    this.dependencies.add(ref.name);
    return decl?.kind === "record" || decl?.kind === "enum" ? { k: decl.kind, name: decl.name } : ERROR;
  }

  // ---- expressions ----

  private expect(e: Expr, type: Type, scope: Scope): IrExpr {
    const t = this.infer(e, scope);
    this.checkAssignable(t.type, type, e.span);
    return t.ir;
  }

  private checkAssignable(actual: Type, expected: Type, span: Span): void {
    if (assignable(actual, expected)) return;
    let suggestion: string | undefined;
    if (expected.k === "optional" && assignable(actual, expected.of)) suggestion = "wrap the value: some(…)";
    else if (actual.k === "optional" && assignable(actual.of, expected)) suggestion = "handle the empty case: value.or(…) or match";
    else if (expected.k === "text" && actual.k === "number") suggestion = 'interpolate it: "{…}"';
    else if (expected.k === "event") suggestion = "name a transition: Save()";
    this.report(span, "AXM3000", "type mismatch", { expected: showType(expected), actual: showType(actual), suggestion });
  }

  private interpolated(e: Expr, scope: Scope): IrExpr {
    const t = this.infer(e, scope);
    if (t.type.k !== "text" && t.type.k !== "number" && t.type.k !== "error") {
      this.report(e.span, "AXM3012", "only Text and Number can be interpolated", { expected: "Text or Number", actual: showType(t.type), suggestion: "convert the value with a function or match" });
    }
    return t.ir;
  }

  private infer(e: Expr, scope: Scope): Typed {
    switch (e.kind) {
      case "number": return { type: NUMBER, ir: { op: "literal", value: e.value } };
      case "boolean": return { type: BOOLEAN, ir: { op: "literal", value: e.value } };
      case "none": return { type: { k: "optional", of: NEVER }, ir: NOTHING };
      case "text": {
        const parts = e.parts.map((p): IrExpr => (typeof p === "string" ? { op: "literal", value: p } : this.interpolated(p, scope)));
        if (parts.length === 0) return { type: TEXT, ir: { op: "literal", value: "" } };
        if (parts.length === 1 && typeof e.parts[0] === "string") return { type: TEXT, ir: parts[0]! };
        return { type: TEXT, ir: { op: "concat", parts } };
      }
      case "dimension":
      case "color":
        return this.fail(e.span, "AXM3013", `a ${e.kind} is only valid in a style or design token`);
      case "name": return this.name(e, scope);
      case "member": return this.member(e, scope);
      case "call": return this.call(e, scope);
      case "list": {
        let of: Type = NEVER;
        const items = e.items.map((item) => {
          const t = this.infer(item, scope);
          const joined = join(of, t.type);
          if (joined) of = joined;
          else this.report(item.span, "AXM3000", "list items must share one type", { expected: showType(of), actual: showType(t.type) });
          return t.ir;
        });
        return { type: { k: "list", of }, ir: { op: "list", items } };
      }
      case "unary": {
        const type = e.op === "!" ? BOOLEAN : NUMBER;
        return { type, ir: { op: "unary", fn: e.op, operand: this.expect(e.operand, type, scope) } };
      }
      case "binary": return this.binary(e, scope);
      case "if": {
        const test = this.expect(e.test, BOOLEAN, scope);
        const a = this.infer(e.then, scope);
        const b = this.infer(e.else, scope);
        return { type: this.branches(a.type, b.type, e.else.span), ir: { op: "if", test, then: a.ir, else: b.ir } };
      }
      case "match": {
        let type: Type = NEVER;
        const m = this.match(e.subject, e.arms, scope, false, (body, inner) => {
          const t = this.infer(body, inner);
          type = this.branches(type, t.type, body.span);
          return t.ir;
        });
        return { type: m.arms.length > 0 ? type : ERROR, ir: { op: "match", ...m } };
      }
      case "lambda":
        return this.fail(e.span, "AXM3014", "a lambda is only valid as an argument of a list operation", { suggestion: "declare a function" });
      case "with": {
        const object = this.infer(e.object, scope);
        if (object.type.k === "error") return INVALID;
        const decl = object.type.k === "record" ? (this.symbols.byName.get(object.type.name)?.decl as DeclOf<"record">) : undefined;
        if (!decl) return this.fail(e.object.span, "AXM3015", "'with' updates a record", { expected: "a record", actual: showType(object.type) });
        this.dependencies.add(decl.name);
        const fields = this.namedArgs(decl.fields, e.args, `record '${decl.name}'`, scope);
        return { type: object.type, ir: { op: "with", object: object.ir, fields } };
      }
    }
  }

  private branches(a: Type, b: Type, span: Span): Type {
    const type = join(a, b);
    if (!type) this.report(span, "AXM3000", "branches must share one type", { expected: showType(a), actual: showType(b) });
    return type ? this.checkOptional(type, span) : ERROR;
  }

  private cell(id: string, address: string, derived: boolean, span: Span, scope: Scope): IrExpr {
    if (scope.pure) this.report(span, "AXM3016", `'${id}' cannot be read here`, { expected: scope.pure });
    this.edge("reads", address);
    this.reads.set(id, derived);
    return { op: "cell", id, derived };
  }

  private name(e: Extract<Expr, { kind: "name" }>, scope: Scope): Typed {
    const local = scope.locals.get(e.name);
    if (local) return { type: local.type, ir: { op: "local", name: e.name, live: local.live } };
    if (!this.symbols.byName.has(e.name)) {
      const candidates = [...scope.locals.keys(), ...this.symbols.byName.keys()];
      const field = [...this.symbols.byName.values()].find((s) => s.decl.kind === "state" && s.decl.fields.some((f) => f.name === e.name));
      return this.fail(e.span, "AXM2001", `unknown name '${e.name}'`, { suggestion: field ? `state is read by its qualified name: ${field.decl.name}.${e.name}` : didYouMean(e.name, candidates) });
    }
    const decl = this.find(e.name, e.span, "value");
    if (!decl) return INVALID;
    if (decl.kind === "resource") {
      return { type: { k: "remote", of: this.foreignType(decl.type) }, ir: this.cell(decl.name, declAddress(decl), false, e.span, scope) };
    }
    const usage: Partial<Record<Decl["kind"], string>> = {
      state: `read a field: ${e.name}.field`, enum: `name a variant: ${e.name}.Variant`, record: `construct it: ${e.name}(field: …)`,
      function: `call it: ${e.name}(…)`, transition: `create an event: ${e.name}(…)`, page: `create a route: ${e.name}(…)`,
    };
    return this.fail(e.span, "AXM2003", `${decl.kind} '${e.name}' is not a value`, { suggestion: usage[decl.kind] });
  }

  /** A declaration named by `e`, unless a local shadows it. */
  private declared(e: Expr, scope: Scope): Decl | undefined {
    return e.kind === "name" && !scope.locals.has(e.name) ? this.symbols.byName.get(e.name)?.decl : undefined;
  }

  private member(e: Extract<Expr, { kind: "member" }>, scope: Scope): Typed {
    const owner = this.declared(e.object, scope);
    if (owner?.kind === "state") {
      const f = this.stateField(owner.name, e.name, e.span);
      if (!f) return INVALID;
      const id = `${owner.name}.${e.name}`;
      return { type: f.type, ir: this.cell(id, `state.${id}`, f.derived, e.span, scope) };
    }
    if (owner?.kind === "enum") return this.variant(owner, e.name, [], e.span, scope);
    if (e.object.kind === "name" && !scope.locals.has(e.object.name) && !owner && Object.hasOwn(TOKEN_CATEGORIES, e.object.name)) {
      return this.fail(e.span, "AXM3013", "a design token is only valid in a style");
    }
    const object = this.infer(e.object, scope);
    const t = object.type;
    if (t.k === "error") return INVALID;
    const property = (fn: string, type: Type): Typed => ({ type, ir: { op: "intrinsic", fn, args: [object.ir] } });
    let known: string[] = [];
    if (t.k === "record") {
      const decl = this.symbols.byName.get(t.name)!.decl as DeclOf<"record">;
      this.dependencies.add(t.name);
      const f = decl.fields.find((x) => x.name === e.name);
      if (f) return { type: this.foreignType(f.type), ir: { op: "field", object: object.ir, name: e.name } };
      known = decl.fields.map((x) => x.name);
    } else if (t.k === "list") {
      known = ["length", "isEmpty", "first"];
      if (e.name === "length") return property("listLength", NUMBER);
      if (e.name === "isEmpty") return property("listIsEmpty", BOOLEAN);
      if (e.name === "first") return { ...property("listFirst", ERROR), type: this.checkOptional({ k: "optional", of: t.of }, e.span) };
    } else if (t.k === "text") {
      known = ["length", "isEmpty"];
      if (e.name === "length") return property("textLength", NUMBER);
      if (e.name === "isEmpty") return property("textIsEmpty", BOOLEAN);
    } else if (t.k === "optional") {
      known = ["isSome"];
      if (e.name === "isSome") return property("isSome", BOOLEAN);
    } else if (t.k === "remote") {
      known = ["isLoading"];
      if (e.name === "isLoading") return property("isLoading", BOOLEAN);
    }
    return this.fail(e.span, "AXM3017", `${showType(t)} has no property '${e.name}'`, { ...(known.length > 0 && { expected: known.join(", ") }), suggestion: didYouMean(e.name, known) });
  }

  private variant(decl: DeclOf<"enum">, name: string, args: Arg[], span: Span, scope: Scope): Typed {
    if (!this.find(decl.name, span, "enum", ["enum"])) return INVALID;
    const v = decl.variants.find((x) => x.name === name);
    if (!v) return this.fail(span, "AXM2001", `enum '${decl.name}' has no variant '${name}'`, { expected: decl.variants.map((x) => x.name).join(", "), suggestion: didYouMean(name, decl.variants.map((x) => x.name)) });
    const values = this.args(v.fields, args, span, `variant '${decl.name}.${name}'`, scope);
    this.edge("uses-type", declAddress(decl));
    return { type: { k: "enum", name: decl.name }, ir: { op: "variant", tag: name, fields: v.fields.map((f, i) => [f.name, values[i] ?? NOTHING]) } };
  }

  private call(e: Extract<Expr, { kind: "call" }>, scope: Scope): Typed {
    if (e.callee.kind === "member") {
      const owner = this.declared(e.callee.object, scope);
      if (owner?.kind === "enum") return this.variant(owner, e.callee.name, e.args, e.span, scope);
      return this.method(e.callee, e.args, e.span, scope);
    }
    if (e.callee.kind !== "name") return this.fail(e.span, "AXM3018", "this expression cannot be called");
    const name = e.callee.name;
    if (name === "some") {
      if (e.args.length !== 1) return this.fail(e.span, "AXM3020", "some takes one value");
      const v = this.infer(e.args[0]!.value, scope);
      return { type: this.checkOptional({ k: "optional", of: v.type }, e.span), ir: v.ir };
    }
    const decl = this.find(name, e.callee.span, "function", ["function", "record", "transition", "page"]);
    if (!decl) return INVALID;
    switch (decl.kind) {
      case "function":
        this.edge("calls", declAddress(decl));
        return { type: this.foreignType(decl.result), ir: { op: "call", fn: name, args: this.args(decl.params, e.args, e.span, `function '${name}'`, scope) } };
      case "transition":
        this.edge("dispatches", declAddress(decl));
        return { type: EVENT, ir: { op: "event", transition: name, args: this.args(decl.params, e.args, e.span, `transition '${name}'`, scope) } };
      case "page": {
        this.edge("navigates", declAddress(decl));
        const type: TypeRef = { name: "Text", args: [], span: decl.path.span };
        const params = routeOf(decl.path).segments.flatMap((s) => ("param" in s ? [{ name: s.param, type, span: decl.path.span }] : []));
        return { type: ROUTE, ir: { op: "route", page: name, args: this.args(params, e.args, e.span, `page '${name}'`, scope) } };
      }
      case "record": {
        this.edge("uses-type", declAddress(decl));
        const fields = this.namedArgs(decl.fields, e.args, `record '${name}'`, scope, e.span);
        return { type: { k: "record", name }, ir: { op: "record", fields } };
      }
      default: return INVALID;
    }
  }

  /** Positional or named arguments, returned in parameter order. */
  private args(params: Param[], args: Arg[], span: Span, what: string, scope: Scope): IrExpr[] {
    const out = new Array<IrExpr | undefined>(params.length).fill(undefined);
    args.forEach((a, i) => {
      const index = a.name === undefined ? i : params.findIndex((p) => p.name === a.name);
      const p = params[index];
      if (!p) {
        this.report(a.span, "AXM3020", a.name === undefined ? `too many arguments for ${what}` : `${what} has no parameter '${a.name}'`, {
          expected: params.length > 0 ? params.map((x) => x.name).join(", ") : "no arguments", suggestion: a.name && didYouMean(a.name, params.map((x) => x.name)),
        });
        return;
      }
      if (out[index]) this.report(a.span, "AXM3020", `'${p.name}' is given twice`);
      out[index] = this.expect(a.value, this.foreignType(p.type), scope);
    });
    const missing = params.filter((_, i) => !out[i]).map((p) => p.name);
    if (missing.length > 0) this.report(span, "AXM3020", `${what} is missing ${missing.join(", ")}`, { expected: missing.join(", ") });
    return out.map((x) => x ?? NOTHING);
  }

  /** Named arguments only. With `complete`, every field must be present. */
  private namedArgs(fields: Param[], args: Arg[], what: string, scope: Scope, complete?: Span): [string, IrExpr][] {
    const out = new Map<string, IrExpr>();
    for (const a of args) {
      const f = fields.find((x) => x.name === a.name);
      if (!f) {
        this.report(a.span, "AXM3020", a.name === undefined ? `${what} takes named arguments` : `${what} has no field '${a.name}'`, {
          expected: fields.map((x) => x.name).join(", "), suggestion: a.name && didYouMean(a.name, fields.map((x) => x.name)),
        });
        continue;
      }
      if (out.has(f.name)) this.report(a.span, "AXM3020", `'${f.name}' is given twice`);
      out.set(f.name, this.expect(a.value, this.foreignType(f.type), scope));
    }
    const missing = complete ? fields.filter((f) => !out.has(f.name)).map((f) => f.name) : [];
    if (missing.length > 0) this.report(complete!, "AXM3020", `${what} is missing ${missing.join(", ")}`, { expected: missing.join(", ") });
    return [...out].sort(([a], [b]) => (a < b ? -1 : 1));
  }

  private method(callee: Extract<Expr, { kind: "member" }>, args: Arg[], span: Span, scope: Scope): Typed {
    const object = this.infer(callee.object, scope);
    const t = object.type;
    if (t.k === "error") return INVALID;
    const named = args.find((a) => a.name !== undefined);
    if (named) return this.fail(named.span, "AXM3020", "operations take positional arguments");

    type Spec = { fn: string; args: (Type | { param: Type; result?: Type })[]; result: Type | ((lambda: Type) => Type) };
    let specs: Record<string, Spec> = {};
    if (t.k === "text") {
      specs = {
        trim: { fn: "trim", args: [], result: TEXT },
        lower: { fn: "lower", args: [], result: TEXT },
        upper: { fn: "upper", args: [], result: TEXT },
        contains: { fn: "textContains", args: [TEXT], result: BOOLEAN },
        startsWith: { fn: "startsWith", args: [TEXT], result: BOOLEAN },
        toNumber: { fn: "toNumber", args: [], result: { k: "optional", of: NUMBER } },
      };
    } else if (t.k === "number") {
      specs = {
        round: { fn: "round", args: [], result: NUMBER },
        mod: { fn: "mod", args: [NUMBER], result: NUMBER },
        fixed: { fn: "fixed", args: [NUMBER], result: TEXT },
      };
    } else if (t.k === "optional") {
      specs = { or: { fn: "or", args: [t.of], result: t.of } };
    } else if (t.k === "remote") {
      specs = { or: { fn: "remoteOr", args: [t.of], result: t.of } };
    } else if (t.k === "list") {
      const { of } = t;
      const test = { param: of, result: BOOLEAN };
      specs = {
        where: { fn: "where", args: [test], result: t },
        any: { fn: "any", args: [test], result: BOOLEAN },
        all: { fn: "all", args: [test], result: BOOLEAN },
        find: { fn: "find", args: [test], result: { k: "optional", of } },
        map: { fn: "map", args: [{ param: of }], result: (r) => ({ k: "list", of: r }) },
        sum: { fn: "sum", args: [{ param: of, result: NUMBER }], result: NUMBER },
        sortBy: { fn: "sortBy", args: [{ param: of }], result: t },
        append: { fn: "append", args: [of], result: t },
        concat: { fn: "listConcat", args: [t], result: t },
        take: { fn: "take", args: [NUMBER], result: t },
        reverse: { fn: "reverse", args: [], result: t },
        contains: { fn: "listContains", args: [of], result: BOOLEAN },
      };
    }
    const spec = Object.hasOwn(specs, callee.name) ? specs[callee.name] : undefined;
    if (!spec) {
      return this.fail(callee.span, "AXM3017", `${showType(t)} has no operation '${callee.name}'`, { expected: Object.keys(specs).join(", ") || "no operations", suggestion: didYouMean(callee.name, Object.keys(specs)) });
    }
    if (args.length !== spec.args.length) {
      return this.fail(span, "AXM3020", `'${callee.name}' takes ${spec.args.length} argument(s)`, { expected: String(spec.args.length), actual: String(args.length) });
    }
    let lambda: Type = NEVER;
    const irArgs = spec.args.map((expected, i): IrExpr => {
      const value = args[i]!.value;
      if ("k" in expected) return this.expect(value, expected, scope);
      const l = this.lambda(value, expected.param, scope);
      lambda = l.type;
      if (expected.result) this.checkAssignable(l.type, expected.result, value.kind === "lambda" ? value.body.span : value.span);
      return l.ir;
    });
    if (callee.name === "sortBy" && lambda.k !== "text" && lambda.k !== "number" && lambda.k !== "error") {
      this.report(args[0]!.span, "AXM3000", "a sort key must be Text or Number", { expected: "Text or Number", actual: showType(lambda) });
    }
    if (callee.name === "contains" && t.k === "list" && !isData(t.of)) this.report(span, "AXM3003", "only data values can be compared", { actual: showType(t.of) });
    const result = typeof spec.result === "function" ? spec.result(lambda) : spec.result;
    return { type: this.checkOptional(result, span), ir: { op: "intrinsic", fn: spec.fn, args: [object.ir, ...irArgs] } };
  }

  private lambda(e: Expr, param: Type, scope: Scope): Typed {
    if (e.kind !== "lambda") return this.fail(e.span, "AXM3014", "expected a lambda", { expected: "item => expression" });
    const locals = this.bind(scope.locals, [{ name: e.param, type: param, span: e.span }], false);
    const body = this.infer(e.body, { ...scope, locals });
    return { type: body.type, ir: { op: "lambda", param: e.param, body: body.ir } };
  }

  private binary(e: Extract<Expr, { kind: "binary" }>, scope: Scope): Typed {
    if (e.op === "==" || e.op === "!=") {
      const a = this.infer(e.left, scope);
      const b = this.infer(e.right, scope);
      const type = join(a.type, b.type);
      if (!type || !isData(type)) {
        return this.fail(e.span, "AXM3019", "these values cannot be compared", { expected: "two data values of one type", actual: `${showType(a.type)} and ${showType(b.type)}`, suggestion: !type && (a.type.k === "optional" || b.type.k === "optional") ? "wrap the plain value: some(…)" : undefined });
      }
      const structural = type.k !== "text" && type.k !== "number" && type.k !== "boolean";
      return { type: BOOLEAN, ir: { op: "equal", negate: e.op === "!=", structural, left: a.ir, right: b.ir } };
    }
    const operand = e.op === "&&" || e.op === "||" ? BOOLEAN : NUMBER;
    const ir: IrExpr = { op: "binary", fn: e.op, left: this.expect(e.left, operand, scope), right: this.expect(e.right, operand, scope) };
    return { type: "+-*/".includes(e.op) ? NUMBER : BOOLEAN, ir };
  }

  /** Checks a match over an optional, a remote or an enum: known, distinct and exhaustive arms. */
  private match<B, R>(subjectExpr: Expr, arms: Arm<B>[], scope: Scope, live: boolean, body: (b: B, scope: Scope) => R): { subject: IrExpr; on: MatchKind; arms: IrArm<R>[] } {
    const subject = this.infer(subjectExpr, scope);
    const t = subject.type;
    let cases: Map<string, { name: string; type: Type }[]> | undefined;
    if (t.k === "optional") cases = new Map([["some", [{ name: "", type: t.of }]], ["none", []]]);
    else if (t.k === "remote") {
      cases = new Map([["idle", []], ["loading", []], ["ready", [{ name: "value", type: t.of }]], ["failed", [{ name: "error", type: { k: "enum", name: "RequestError" } }]]]);
      this.dependencies.add("RequestError");
    } else if (t.k === "enum") {
      const decl = this.symbols.byName.get(t.name)!.decl as DeclOf<"enum">;
      this.dependencies.add(t.name);
      cases = new Map(decl.variants.map((v) => [v.name, v.fields.map((f) => ({ name: f.name, type: this.foreignType(f.type) }))]));
    } else if (t.k !== "error") {
      this.report(subjectExpr.span, "AXM3030", "this value cannot be matched", { expected: "Optional, Remote or an enum", actual: showType(t), suggestion: "use 'if'" });
    }
    const on: MatchKind = t.k === "optional" ? "optional" : "tagged";
    if (!cases) return { subject: subject.ir, on, arms: [] };
    const seen = new Set<string>();
    const out: IrArm<R>[] = [];
    for (const arm of arms) {
      const { tag, binds, span } = arm.pattern;
      const fields = tag === "_" ? [] : cases.get(tag);
      if (!fields) {
        this.report(span, "AXM3031", `${showType(t)} has no case '${tag}'`, { expected: [...cases.keys()].join(", "), suggestion: didYouMean(tag, cases.keys()) });
        continue;
      }
      if (seen.has(tag) || seen.has("_")) this.report(span, "AXM3032", `case '${tag}' can never match`);
      seen.add(tag);
      if (binds.length !== fields.length) {
        this.report(span, "AXM3033", `case '${tag}' binds ${fields.length} value(s)`, { expected: String(fields.length), actual: String(binds.length), suggestion: fields.length > 0 ? `${tag}(${fields.map((f) => f.name || "value").join(", ")})` : tag });
        continue;
      }
      const locals = this.bind(scope.locals, binds.map((name, i) => ({ name, type: fields[i]!.type, span })), live);
      out.push({ tag, binds: binds.flatMap((name, i) => (name === "_" ? [] : [{ name, field: fields[i]!.name }])), body: body(arm.body, { ...scope, locals }) });
    }
    const missing = seen.has("_") ? [] : [...cases.keys()].filter((c) => !seen.has(c));
    if (missing.length > 0) this.report(subjectExpr.span, "AXM3034", "match is not exhaustive", { expected: [...cases.keys()].join(", "), actual: [...seen].join(", ") || "no cases", suggestion: `add ${missing.join(", ")}` });
    return { subject: subject.ir, on, arms: out };
  }

  // ---- views ----

  private viewRoot(body: ViewNode[], name: string, kind: string, scope: Scope, container: string, surface: Surface): IrView[] {
    const aliases: { name: string; span: Span }[] = [];
    walkView(body, `${kind}.${name}`, `${kind}.${name}`, (node, address) => {
      this.viewAddresses.set(node, address);
      if (node.kind === "element" && node.alias) aliases.push({ name: node.alias, span: node.span });
    });
    this.unique(aliases, "node alias");
    for (const n of body) {
      if (n.kind === "style" || n.kind === "on") this.report(n.span, "AXM4010", `'${n.kind}' belongs to an element`, { suggestion: "put it inside an element's { }" });
    }
    return this.view(body, scope, container, surface);
  }

  private view(nodes: ViewNode[], scope: Scope, container: string, surface: Surface): IrView[] {
    return nodes.flatMap((node): IrView[] => {
      if (node.kind === "style" || node.kind === "on") return []; // handled by the enclosing element
      return this.at(this.viewAddresses.get(node)!, () => {
        const block = (inner: ViewNode[], s = scope) => {
          for (const n of inner) {
            if (n.kind === "style" || n.kind === "on") this.report(n.span, "AXM4010", `'${n.kind}' cannot be conditional`, { suggestion: n.kind === "style" ? "use 'style when condition { … }'" : "put the condition in the transition" });
          }
          return this.view(inner, s, container, surface);
        };
        switch (node.kind) {
          case "element": return [this.element(node, scope, container, surface)];
          case "if": return [{ op: "if", test: this.expect(node.test, BOOLEAN, scope), then: block(node.then), else: block(node.else) }];
          case "for": {
            const list = this.infer(node.list, scope);
            const isList = list.type.k === "list";
            if (!isList && list.type.k !== "error") this.report(node.list.span, "AXM3000", "'for' iterates a list", { expected: "List", actual: showType(list.type) });
            const of = list.type.k === "list" ? list.type.of : ERROR;
            const keyLocals = this.bind(scope.locals, [{ name: node.item, type: of, span: node.span }], false);
            const key = this.infer(node.key, { locals: keyLocals, pure: "a key depends only on the item" });
            if (!["text", "number", "error"].includes(key.type.k)) this.report(node.key.span, "AXM3000", "a key must be Text or Number", { expected: "Text or Number", actual: showType(key.type) });
            const locals = new Map(keyLocals).set(node.item, { type: of, live: true });
            return [{ op: "for", item: node.item, list: list.ir, key: key.ir, body: block(node.body, { ...scope, locals }) }];
          }
          case "match": return [{ op: "match", ...this.match(node.subject, node.arms, scope, true, (b, s) => block(b, s)) }];
          case "slot":
            if (this.decl.kind !== "component") this.report(node.span, "AXM4011", "'slot' is only valid in a component");
            else if (container !== ANYWHERE && container !== COMPONENT_ROOT) this.report(node.span, "AXM4012", `'slot' cannot be placed in '${container}'`);
            return [{ op: "slot" }];
        }
      });
    });
  }

  private place(names: readonly string[], container: string, span: Span): void {
    for (const name of names) {
      const within = ELEMENTS[name]?.within;
      const parent = ELEMENTS[container];
      const allowed = parent && Array.isArray(parent.children) ? (parent.children as readonly string[]) : undefined;
      if (allowed && !allowed.includes(name)) this.report(span, "AXM4012", `'${name}' cannot be placed in '${container}'`, { expected: allowed.join(", "), actual: name });
      else if (within && container !== COMPONENT_ROOT && !within.includes(container)) this.report(span, "AXM4012", `'${name}' must be placed in '${within.join("' or '")}'`, { expected: within.join(", "), actual: container });
    }
  }

  private element(node: ElementNode, scope: Scope, container: string, surface: Surface): IrView {
    const spec = Object.hasOwn(ELEMENTS, node.name) ? ELEMENTS[node.name]! : undefined;
    if (!spec) return this.component(node, scope, container, surface);
    this.place([node.name], container, node.span);

    const props: [string, IrExpr][] = [];
    const events: Extract<IrView, { op: "element" }>["events"] = [];
    let eventTypes = spec.events ?? {};
    let propSpecs = spec.props;
    const byName = new Map(node.args.map((a) => [a.name, a]));
    for (const a of node.args) if (a.name === undefined) this.report(a.span, "AXM3020", `'${node.name}' takes named arguments`, { expected: Object.keys(spec.props).join(", ") });
    this.unique(node.args.flatMap((a) => (a.name ? [{ name: a.name, span: a.span }] : [])), "argument");

    if (node.name === "select") {
      const value = byName.get("value") && this.infer(byName.get("value")!.value, scope);
      const type = value?.type ?? ERROR;
      if (!isData(type)) this.report(byName.get("value")!.span, "AXM3003", "select chooses between data values", { actual: showType(type) });
      const textArg = byName.get("text");
      const label = textArg && this.lambda(textArg.value, type, scope);
      if (label) this.checkAssignable(label.type, TEXT, textArg.value.span);
      if (value) props.push(["value", value.ir]);
      if (label) props.push(["text", label.ir]);
      propSpecs = { ...propSpecs, options: { type: { k: "list", of: type } } };
      eventTypes = { change: type };
      for (const n of ["value", "text"]) if (!byName.has(n)) this.report(node.span, "AXM3020", `'select' is missing '${n}'`, { expected: n });
    }
    for (const a of node.args) {
      if (a.name === undefined || Object.hasOwn(propSpecs, a.name) || (node.name === "select" && (a.name === "value" || a.name === "text"))) continue;
      this.report(a.span, "AXM3020", `'${node.name}' has no property '${a.name}'`, { expected: Object.keys(propSpecs).join(", ") || "no properties", suggestion: didYouMean(a.name, Object.keys(propSpecs)) });
    }
    for (const [name, p] of Object.entries(propSpecs)) {
      const arg = byName.get(name);
      if (!arg) {
        if (!p.optional) this.report(node.span, "AXM3020", `'${node.name}' is missing '${name}'`, { expected: `${name}: ${showType(p.type)}` });
        continue;
      }
      const ir = this.expect(arg.value, p.type, scope);
      if (p.literal) this.literalProp(node.name, name, p.literal, p.oneOf, arg);
      props.push([name, ir]);
    }
    if (node.name === "region") {
      const role = literalText(byName.get("role")?.value);
      if ((role === "navigation" || role === "section" || role === "aside") && !byName.has("label")) this.report(node.span, "AXM4020", `a ${role} region needs a label`, { expected: "label: …" });
    }

    for (const n of node.body) {
      if (n.kind !== "on") continue;
      if (!Object.hasOwn(eventTypes, n.event)) {
        this.report(n.span, "AXM4021", `'${node.name}' has no event '${n.event}'`, { expected: Object.keys(eventTypes).join(", ") || "no events", suggestion: Object.keys(eventTypes).length === 0 ? "only button, link, form, field, checkbox and select are interactive" : undefined });
        continue;
      }
      if (events.some((x) => x.event === n.event)) this.report(n.span, "AXM4021", `'${n.event}' is handled twice`);
      const payload = eventTypes[n.event];
      if (n.param !== undefined && !payload) this.report(n.span, "AXM4021", `'${n.event}' carries no value`);
      const locals = n.param !== undefined ? this.bind(scope.locals, [{ name: n.param, type: payload ?? ERROR, span: n.span }], false) : scope.locals;
      events.push({ event: n.event, ...(n.param !== undefined && { param: n.param }), handler: this.expect(n.handler, EVENT, { ...scope, locals }) });
    }
    const isSubmit = byName.get("submit")?.value.kind === "boolean" && (byName.get("submit")!.value as { value: boolean }).value;
    for (const name of Object.keys(eventTypes)) {
      if (!events.some((x) => x.event === name) && !(node.name === "button" && isSubmit)) {
        this.report(node.span, "AXM4022", `'${node.name}' does not handle '${name}'`, { expected: `on ${name}${eventTypes[name] ? "(value)" : ""} -> …` });
      }
    }

    const styles = this.styles(node, scope, surface);
    const content = node.body.filter((n) => n.kind !== "on" && n.kind !== "style");
    if (content.length > 0 && spec.children === undefined) this.report(content[0]!.span, "AXM4012", `'${node.name}' has no content`, { suggestion: "place the node next to it" });
    const children = this.view(content, scope, Array.isArray(spec.children) ? node.name : ANYWHERE, styles.surface);
    events.sort((a, b) => (a.event < b.event ? -1 : 1));
    return { op: "element", element: node.name, props, ...(styles.rule && { style: styles.rule }), conditional: styles.conditional, events, children };
  }

  private literalProp(element: string, name: string, literal: string, oneOf: readonly string[] | undefined, arg: Arg): void {
    if (literal === "integer") {
      if (arg.value.kind !== "number" || !Number.isInteger(arg.value.value) || arg.value.value < 1 || arg.value.value > 6) this.report(arg.value.span, "AXM4023", `invalid ${name} for '${element}'`, { expected: "a literal from 1 to 6" });
      return;
    }
    const value = literalText(arg.value);
    let expected: string | undefined;
    if (value === undefined) expected = "a literal string";
    else if (oneOf && !oneOf.includes(value)) expected = oneOf.join(", ");
    else if (literal === "https" && !(originOf(value) && !/[\s"<>\\]/.test(value))) expected = 'an absolute URL such as "https://example.com/"';
    else if (literal === "asset" && (!/^[A-Za-z0-9_-][A-Za-z0-9._-]*(\/[A-Za-z0-9_-][A-Za-z0-9._-]*)*$/.test(value))) expected = "a path relative to the assets directory";
    if (expected) this.report(arg.value.span, "AXM4023", `invalid ${name} for '${element}'`, { expected, ...(value !== undefined && { actual: JSON.stringify(value) }), suggestion: value !== undefined && oneOf ? didYouMean(value, oneOf) : undefined });
  }

  private component(node: ElementNode, scope: Scope, container: string, surface: Surface): IrView {
    const invalid: IrView = { op: "slot" };
    if (!this.symbols.byName.has(node.name)) {
      const names = [...Object.keys(ELEMENTS), ...[...this.symbols.byName.values()].filter((s) => s.decl.kind === "component").map((s) => s.decl.name)];
      this.report(node.span, "AXM2001", `unknown element or component '${node.name}'`, { suggestion: didYouMean(node.name, names) });
      return invalid;
    }
    const decl = this.find(node.name, node.span, "component", ["component"]) as DeclOf<"component"> | undefined;
    if (!decl) return invalid;
    this.edge("renders", declAddress(decl));
    this.place(this.symbols.rootsOf(decl.name).filter((r) => r !== "slot"), container, node.span);
    const given = this.namedArgs(decl.params, node.args, `component '${decl.name}'`, scope);
    const supplied = new Set(given.map(([n]) => n));
    for (const p of decl.params) {
      if (supplied.has(p.name)) continue;
      if (p.type.name === "Optional") given.push([p.name, NOTHING]);
      else this.report(node.span, "AXM3020", `component '${decl.name}' is missing '${p.name}'`, { expected: `${p.name}: …` });
    }
    for (const n of node.body) {
      if (n.kind === "style" || n.kind === "on") this.report(n.span, "AXM4010", `'${n.kind}' cannot be applied to a component`, { suggestion: n.kind === "on" ? "pass an Event argument" : "style an element around it, or pass a parameter" });
    }
    if (node.bodySpan && !hasSlot(decl.body)) this.report(node.bodySpan, "AXM4012", `component '${decl.name}' has no slot for content`);
    given.sort(([a], [b]) => (a < b ? -1 : 1));
    return {
      op: "component", name: decl.name, args: given,
      ...(node.bodySpan && { children: this.view(node.body, scope, ANYWHERE, { color: undefined, background: undefined }) }),
    };
  }

  // ---- styles ----

  private styles(node: ElementNode, scope: Scope, inherited: Surface): { rule?: StyleRule; conditional: { rule: StyleRule; test: IrExpr }[]; surface: Surface } {
    const base: [string, string][] = [];
    const hover: [string, string][] = [];
    const below: StyleRule["below"] = [];
    const conditional: { rule: StyleRule; test: IrExpr }[] = [];
    const own: Surface = { ...inherited };
    const blocks = node.body.filter((n) => n.kind === "style");
    blocks.sort((a, b) => Number(b.variant.kind === "base") - Number(a.variant.kind === "base"));
    for (const block of blocks) {
      const { css, surface } = this.styleBlock(block.props);
      const v = block.variant;
      const seen = { ...own, ...surface };
      if ((surface.color || surface.background) && seen.color && seen.background) this.contrast(seen as { color: string; background: string }, block.span);
      if (v.kind === "base") {
        if (base.length > 0) this.report(block.span, "AXM4030", "an element has one unconditional style block");
        base.push(...css);
        Object.assign(own, surface);
      } else if (v.kind === "hover") hover.push(...css);
      else if (v.kind === "below") {
        this.dependencies.add(`token:breakpoint.${v.breakpoint}`);
        if (!this.symbols.token("breakpoint", v.breakpoint)) this.unknownToken("breakpoint", v.breakpoint, block.span);
        this.edge("uses-token", `design.breakpoint.${v.breakpoint}`);
        below.push({ breakpoint: v.breakpoint, props: css });
      } else {
        const rule = styleRule(css, [], [], true);
        conditional.push({ rule, test: this.expect(v.test, BOOLEAN, scope) });
        // Descendants may now sit on either surface; stop claiming to know which.
        if (surface.color) own.color = undefined;
        if (surface.background) own.background = undefined;
      }
    }
    const rule = base.length + hover.length + below.length > 0 ? styleRule(base, hover, below, false) : undefined;
    return { ...(rule && { rule }), conditional, surface: own };
  }

  private styleBlock(props: Arg[]): { css: [string, string][]; surface: Partial<Surface> } {
    const order = Object.keys(STYLES);
    const surface: Partial<Surface> = {};
    this.unique(props.map((p) => ({ name: p.name!, span: p.span })), "style property");
    const known = props.filter((p) => {
      if (Object.hasOwn(STYLES, p.name!)) return true;
      this.report(p.span, "AXM4031", `unknown style property '${p.name}'`, { suggestion: didYouMean(p.name!, order) });
      return false;
    });
    known.sort((a, b) => order.indexOf(a.name!) - order.indexOf(b.name!));
    const css = known.flatMap((p) => {
      const spec = STYLES[p.name!]!;
      const value = this.styleValue(p.value, spec.kind);
      if (value === undefined) return [];
      if (p.name === "color" || p.name === "background") surface[p.name] = this.tokenColor(p.value);
      return spec.css(value);
    });
    return { css, surface };
  }

  private tokenColor(e: Expr): string | undefined {
    if (e.kind !== "member") return undefined;
    this.dependencies.add(`token:color.${e.name}`);
    const value = this.symbols.token("color", e.name);
    return value?.kind === "color" ? value.value : undefined;
  }

  private unknownToken(category: string, name: string, span: Span): void {
    const names = this.symbols.design?.tokens.filter((t) => t.category === category).map((t) => t.name) ?? [];
    this.report(span, "AXM4003", `unknown design token '${category}.${name}'`, { expected: names.map((n) => `${category}.${n}`).join(", ") || `a ${category} token in 'design'`, suggestion: didYouMean(name, names) });
  }

  private styleValue(e: Expr, kind: StyleKind): string | undefined {
    if (typeof kind === "object") {
      const word = literalText(e);
      if (word !== undefined && Object.hasOwn(kind.words, word)) return kind.words[word];
      this.report(e.span, "AXM4032", "invalid style value", { expected: Object.keys(kind.words).map((w) => JSON.stringify(w)).join(", "), ...(word !== undefined && { actual: JSON.stringify(word), suggestion: didYouMean(word, Object.keys(kind.words)) }) });
      return undefined;
    }
    if (e.kind === "member" && e.object.kind === "name" && Object.hasOwn(TOKEN_CATEGORIES, e.object.name) && e.object.name !== "breakpoint") {
      const category = e.object.name;
      if (TOKEN_CATEGORIES[category] === kind) {
        this.dependencies.add("design");
        if (!this.symbols.design?.tokens.some((t) => t.category === category && t.name === e.name)) {
          this.unknownToken(category, e.name, e.span);
          return undefined;
        }
        this.edge("uses-token", `design.${category}.${e.name}`);
        return `var(--${category}-${e.name})`;
      }
    }
    if (kind === "number" && e.kind === "number") return String(e.value);
    if (kind === "length") {
      if (e.kind === "dimension") return `${e.value}${e.unit}`;
      if (e.kind === "binary" && e.op === "*" && e.right.kind === "number") {
        const left = this.styleValue(e.left, kind);
        return left && `calc(${left} * ${e.right.value})`;
      }
      if (e.kind === "binary" && (e.op === "+" || e.op === "-")) {
        const left = this.styleValue(e.left, kind);
        const right = this.styleValue(e.right, kind);
        return left && right && `calc(${left} ${e.op} ${right})`;
      }
    }
    const expected = { color: "a color token such as color.primary", length: "a length token or dimension, optionally multiplied by a number", number: "a number literal", font: "a font token such as font.body" }[kind];
    this.report(e.span, "AXM4032", "invalid style value", { expected, suggestion: e.kind === "color" ? "declare the color as a token in 'design'" : undefined });
    return undefined;
  }

  private contrast(s: { color: string; background: string }, span: Span): void {
    const ratio = contrastRatio(s.color, s.background);
    if (ratio < 4.5) this.report(span, "AXM5001", "text contrast is below WCAG 2.2 AA", { expected: "at least 4.5:1", actual: `${ratio.toFixed(2)}:1 (${s.color} on ${s.background})` }, "warning");
  }
}

export const PRELUDE_PATH = "axiom:prelude";

function styleRule(base: [string, string][], hover: [string, string][], below: StyleRule["below"], conditional: boolean): StyleRule {
  const className = `x${sha256(canonical([base, hover, below, conditional])).slice(0, 10)}`;
  return { className, base, hover, below, conditional };
}

export function literalText(e: Expr | undefined): string | undefined {
  if (e?.kind !== "text" || e.parts.some((p) => typeof p !== "string")) return undefined;
  return e.parts.join("");
}

function fontName(name: string): string {
  return /^(serif|sans-serif|monospace|cursive|system-ui|ui-[a-z-]+)$/.test(name) ? name : JSON.stringify(name);
}

/** Origin of a literal URL prefix. Plain HTTP is accepted only for local development hosts. */
export function originOf(url: string): string | undefined {
  return /^(https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)*(?::\d{1,5})?|http:\/\/(?:localhost|127\.0\.0\.1)(?::\d{1,5})?)\//.exec(url)?.[1];
}

export function contrastRatio(a: string, b: string): number {
  const luminance = (hex: string) => {
    const full = hex.length === 4 ? [...hex.slice(1)].map((c) => c + c).join("") : hex.slice(1);
    const [r, g, bl] = [0, 2, 4].map((i) => {
      const c = parseInt(full.slice(i, i + 2), 16) / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    }) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}
