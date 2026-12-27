import { readFileSync } from "node:fs";
import { posix } from "node:path";
import type { Decl, DeclOf, ElementNode, Module, ViewNode } from "./ast.ts";
import { declAddress, walkView } from "./ast.ts";
import { type Edge, PRELUDE_PATH, type UnitResult, checkUnit, literalText } from "./checker.ts";
import { collectRules, linkCss } from "./codegen/css.ts";
import { documentHtml } from "./codegen/html.ts";
import { linkJavaScript, unitJavaScript } from "./codegen/javascript.ts";
import { type Diagnostic, type DiagnosticDetail, type Span, didYouMean, makeDiagnostic } from "./diagnostics.ts";
import { type Location, type SemanticGraph, buildGraph, unitAddress } from "./graph.ts";
import { canonical, semanticHash, sha256 } from "./hash.ts";
import type { IrUnit, StyleRule } from "./ir.ts";
import { parseModule } from "./parser.ts";
import { SymbolTable, routeOf } from "./symbols.ts";
import { validateOutput } from "./validate.ts";
import { COMPILER_VERSION, LANGUAGE_VERSION } from "./version.ts";

/** Everything a compilation may observe. The compiler reads no clock, environment or other file. */
export interface Input {
  /** Entry module path, relative to the source root, with `/` separators. */
  entry: string;
  readSource(path: string): string | undefined;
  readAsset(path: string): Uint8Array | undefined;
}

export interface Manifest {
  format: 1;
  buildId: string;
  graphHash: string;
  application: { id: string; version: string };
  toolchain: { compiler: string; language: string; library: string };
  sources: { path: string; sha256: string }[];
  capabilities: { network: string[] };
  files: { path: string; sha256: string; bytes: number }[];
}

/** Work done by one compilation, as names of units, so tests can assert exactly what was reused. */
export interface Stats {
  parsed: string[];
  checked: string[];
  generated: string[];
  units: number;
}

export interface Compilation {
  ok: boolean;
  diagnostics: Diagnostic[];
  modules: Module[];
  sources: Map<string, string>;
  graph: SemanticGraph | undefined;
  locations: Map<string, Location>;
  units: IrUnit[];
  files: Map<string, string | Uint8Array>;
  manifest: Manifest | undefined;
  stats: Stats;
}

interface CachedUnit {
  dependencies: [string, string][];
  result: UnitResult;
}

const libraryFile = (path: string): string => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
const PRELUDE = libraryFile("standard-library/prelude.axm");
const RUNTIME = libraryFile("runtime/runtime.js");
/** The parts of the toolchain that are copied into or observable from the output. */
const LIBRARY_HASH = sha256(canonical([PRELUDE, RUNTIME, linkCss([], () => [])]));

/**
 * An incremental compiler. A session retains, per declaration, the checked unit together with the
 * hashes of the interfaces it consulted; the unit is reused while those hashes are unchanged.
 * A fresh session and a warm one always produce the same output.
 */
export class Session {
  private parsed = new Map<string, { hash: string; result: ReturnType<typeof parseModule> }>();
  private units = new Map<string, CachedUnit>();
  private fragments = new WeakMap<IrUnit, { assets: string; js: string }>();
  private rules = new WeakMap<IrUnit, StyleRule[]>();

  compile(input: Input): Compilation {
    const stats: Stats = { parsed: [], checked: [], generated: [], units: 0 };
    const out: Compilation = {
      ok: false, diagnostics: [], modules: [], sources: new Map(), graph: undefined, locations: new Map(),
      units: [], files: new Map(), manifest: undefined, stats,
    };
    const { modules, diagnostics } = out;
    this.load(input, out);
    // An import of a missing name is an error, but the program can still be analysed around it.
    if (diagnostics.some((d) => isError(d) && d.code !== "AXM2022")) return finish(out);

    const symbols = new SymbolTable(modules);
    const context: Context = { ...out, symbols, edges: [] };
    if (!checkNames(context)) return finish(out);

    const units = new Map<string, IrUnit>();
    const live = new Map<string, CachedUnit>();
    const edges = new Map<Decl, Edge[]>();
    for (const module of modules) {
      const visible = [...module.decls.map((d) => d.name), ...module.imports.flatMap((i) => i.names.map((n) => n.text))].sort();
      for (const decl of module.decls) {
        stats.units++;
        const key = sha256(canonical([semanticHash(decl), visible]));
        let cached = this.units.get(key);
        if (!cached || cached.dependencies.some(([name, hash]) => symbols.interfaceHash(name) !== hash)) {
          stats.checked.push(declAddress(decl));
          const result = checkUnit(decl, module, out.sources.get(module.path)!, symbols);
          cached = { result, dependencies: result.dependencies.map((d) => [d, symbols.interfaceHash(d)]) };
        }
        // Diagnostics carry positions, which the key ignores, so only clean results are reusable.
        if (cached.result.diagnostics.length === 0) live.set(key, cached);
        diagnostics.push(...cached.result.diagnostics);
        edges.set(decl, cached.result.edges);
        if (cached.result.unit) units.set(declAddress(decl), cached.result.unit);
      }
    }
    this.units = live;

    const { graph, locations } = buildGraph(modules, edges);
    context.edges = graph.edges;
    checkProgram(context);
    out.graph = graph;
    out.locations = locations;
    const assets = loadAssets(context, input);
    if (diagnostics.some(isError)) return finish(out);

    out.units = reachable(units, context.edges);
    this.link(out, assets);
    return finish(out);
  }

  private load(input: Input, out: Compilation): void {
    const visit = (path: string, text: string): void => {
      if (out.sources.has(path)) return;
      out.sources.set(path, text);
      const hash = sha256(text);
      let entry = this.parsed.get(path);
      if (entry?.hash !== hash) {
        entry = { hash, result: parseModule(path, text) };
        this.parsed.set(path, entry);
        out.stats.parsed.push(path);
      }
      const { module, diagnostics } = entry.result;
      out.modules.push(module);
      out.diagnostics.push(...diagnostics);
      for (const i of module.imports) {
        const report = (span: Span, code: string, message: string, detail?: DiagnosticDetail) => out.diagnostics.push(makeDiagnostic(path, text, span, code, message, detail));
        const target = posix.normalize(posix.join(posix.dirname(path), i.path));
        if (!/^\.\.?\//.test(i.path) || !i.path.endsWith(".axm") || target.startsWith("../")) {
          report(i.span, "AXM2020", "invalid module path", { expected: 'a relative path to a .axm file inside the source root, such as "./users.axm"', actual: JSON.stringify(i.path) });
          continue;
        }
        const source = input.readSource(target);
        if (source === undefined) {
          report(i.span, "AXM2021", `module '${target}' does not exist`);
          continue;
        }
        visit(target, source);
        const exported = out.modules.find((m) => m.path === target)!.decls.map((d) => d.name);
        // A module that failed to parse may be missing declarations; do not blame the import.
        if (this.parsed.get(target)!.result.diagnostics.length > 0) continue;
        for (const n of i.names) {
          if (!exported.includes(n.text)) report(n, "AXM2022", `module '${target}' does not declare '${n.text}'`, { suggestion: didYouMean(n.text, exported) });
        }
      }
    };
    visit(PRELUDE_PATH, PRELUDE);
    const entry = input.readSource(input.entry);
    if (entry === undefined) out.diagnostics.push(makeDiagnostic(input.entry, "", { start: 0, end: 0 }, "AXM2021", `module '${input.entry}' does not exist`));
    else visit(input.entry, entry);
  }

  private link(out: Compilation, assets: Map<string, { path: string; data: Uint8Array }>): void {
    const app = out.units.find((u) => u.kind === "application")!;
    const js = (unit: IrUnit): string => {
      const used: string[] = [];
      const cached = this.fragments.get(unit);
      if (cached) {
        const current = (JSON.parse(cached.assets) as [string, string][]).every(([source, path]) => assets.get(source)?.path === path);
        if (current) return cached.js;
      }
      const text = unitJavaScript(unit, (source) => {
        used.push(source);
        return `/${assets.get(source)!.path}`;
      });
      out.stats.generated.push(declAddress(unit as unknown as Decl));
      this.fragments.set(unit, { js: text, assets: JSON.stringify(used.map((s) => [s, assets.get(s)!.path])) });
      return text;
    };
    const rules = (unit: IrUnit): StyleRule[] => {
      let r = this.rules.get(unit);
      if (!r) {
        r = unit.kind === "component" || unit.kind === "page" ? collectRules(unit.body) : [];
        this.rules.set(unit, r);
      }
      return r;
    };
    const files = out.files;
    files.set("index.html", documentHtml(app));
    files.set("app.css", linkCss(out.units, rules));
    files.set("app.js", linkJavaScript(out.units, js));
    files.set("runtime.js", RUNTIME);
    for (const a of [...assets.values()].sort((x, y) => (x.path < y.path ? -1 : 1))) files.set(a.path, a.data);
    const problems = validateOutput(files);
    if (problems.length > 0) throw new Error(`AXIOM compiler defect: ${problems.join("; ")}`);

    const digests = [...files].map(([path, data]) => ({ path, sha256: sha256(data), bytes: typeof data === "string" ? Buffer.byteLength(data) : data.length }));
    const toolchain = { compiler: COMPILER_VERSION, language: LANGUAGE_VERSION, library: LIBRARY_HASH };
    out.manifest = {
      format: 1,
      buildId: sha256(canonical({ graph: out.graph!.hash, toolchain, assets: [...assets.values()].map((a) => a.path).sort() })),
      graphHash: out.graph!.hash,
      application: { id: app.id, version: app.version },
      toolchain,
      sources: [...out.sources].filter(([path]) => path !== PRELUDE_PATH).map(([path, text]) => ({ path, sha256: sha256(text) })).sort((a, b) => (a.path < b.path ? -1 : 1)),
      capabilities: { network: app.network },
      files: digests,
    };
    files.set("manifest.json", `${JSON.stringify(out.manifest, null, 2)}\n`);
  }
}

const isError = (d: Diagnostic): boolean => d.severity === "error";

function finish(out: Compilation): Compilation {
  out.diagnostics.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : a.start.offset - b.start.offset));
  out.ok = !out.diagnostics.some(isError);
  return out;
}

// ---- whole-program rules ----

interface Context {
  modules: Module[];
  sources: Map<string, string>;
  diagnostics: Diagnostic[];
  symbols: SymbolTable;
  edges: Edge[];
}

function reportIn(c: Context, module: Module, span: Span, code: string, message: string, detail?: DiagnosticDetail, severity?: "warning"): void {
  c.diagnostics.push(makeDiagnostic(module.path, c.sources.get(module.path)!, span, code, message, detail, severity));
}

function* declarations(c: Context): Generator<[Decl, Module]> {
  for (const module of c.modules) for (const decl of module.decls) yield [decl, module];
}

const BUILT_IN = new Set(["Text", "Number", "Boolean", "Event", "Route", "List", "Optional", "Remote", "some", "color", "space", "size", "radius", "font", "breakpoint"]);

/** Returns false when declarations clash, which leaves names without a meaning. */
function checkNames(c: Context): boolean {
  const reported = c.diagnostics.length;
  const seen = new Map<string, string>();
  const singletons = new Set<string>();
  for (const [decl, module] of declarations(c)) {
    if (decl.kind === "application" || decl.kind === "design") {
      if (singletons.has(decl.kind)) reportIn(c, module, decl.nameSpan, "AXM2004", `a program has one '${decl.kind}' declaration`);
      singletons.add(decl.kind);
      continue;
    }
    const owner = seen.get(decl.name);
    if (owner !== undefined) reportIn(c, module, decl.nameSpan, "AXM2004", `'${decl.name}' is already declared in '${owner}'`, { suggestion: "declaration names are unique across the application" });
    else if (BUILT_IN.has(decl.name)) reportIn(c, module, decl.nameSpan, "AXM2005", `'${decl.name}' is a built-in name`);
    else if (!/^[A-Z]/.test(decl.name) && decl.kind !== "function") reportIn(c, module, decl.nameSpan, "AXM2009", `${decl.kind} names start with a capital letter`, { suggestion: decl.name[0]!.toUpperCase() + decl.name.slice(1) });
    seen.set(decl.name, module.path);
  }
  if (!singletons.has("application")) {
    const entry = c.modules.find((m) => m.path !== PRELUDE_PATH)!;
    reportIn(c, entry, { start: 0, end: 0 }, "AXM2011", "the program has no 'application' declaration", { expected: "application Name { … }" });
  }
  return c.diagnostics.length === reported;
}

function checkProgram(c: Context): void {
  const at = new Map([...declarations(c)].map(([decl, module]) => [declAddress(decl), { decl, module }]));

  // Routes: a home page exists and no two pages match the same locations.
  const routes = new Map<string, string>();
  for (const [decl, module] of declarations(c)) {
    if (decl.kind !== "page") continue;
    const shape = `/${routeOf(decl.path).segments.map((s) => ("literal" in s ? s.literal : "{}")).join("/")}`;
    if (routes.has(shape)) reportIn(c, module, decl.path.span, "AXM2012", `page '${decl.name}' has the same route as '${routes.get(shape)}'`);
    routes.set(shape, decl.name);
  }
  if (!routes.has("/")) {
    const app = c.modules.find((m) => m.decls.some((d) => d.kind === "application"))!;
    reportIn(c, app, c.symbols.application!.nameSpan, "AXM2013", "no page is served at \"/\"", { expected: 'page Home at "/" { … }' });
  }

  // Termination: functions, derived state and components may not refer to themselves.
  const graph = (kind: Edge["kind"], from: RegExp, unit = true): Map<string, string[]> => {
    const g = new Map<string, string[]>();
    for (const e of c.edges) {
      if (e.kind !== kind || !from.test(e.from) || !from.test(e.to)) continue;
      const source = unit ? unitAddress(e.from) : e.from;
      g.set(source, [...(g.get(source) ?? []), e.to]);
    }
    return g;
  };
  for (const [g, what] of [[graph("calls", /^function\./), "function"], [graph("renders", /^component\./), "component"], [graph("reads", /^state\./, false), "derived state"]] as const) {
    for (const cycle of cycles(g)) {
      const { decl, module } = at.get(unitAddress(cycle[0]!))!;
      const span = decl.kind === "state" ? decl.fields.find((f) => `state.${decl.name}.${f.name}` === cycle[0])!.span : decl.nameSpan;
      reportIn(c, module, span, "AXM3040", `${what} depends on itself`, { actual: [...cycle, cycle[0]!].map((a) => a.replace(/^\w+\./, "")).join(" -> "), expected: "a definition that terminates" });
    }
  }

  const used = new Set(c.edges.filter((e) => unitAddress(e.from) !== unitAddress(e.to)).map((e) => unitAddress(e.to)));
  for (const [address, { decl, module }] of at) {
    if (module.path === PRELUDE_PATH || !["function", "component", "transition", "resource"].includes(decl.kind)) continue;
    if (!used.has(address)) reportIn(c, module, decl.nameSpan, "AXM6001", `${decl.kind} '${decl.name}' is never used`, { suggestion: "it is omitted from the output" }, "warning");
  }
}

/** One representative cycle per strongly connected group, starting at its smallest address. */
function cycles(graph: Map<string, string[]>): string[][] {
  const done = new Set<string>();
  const found: string[][] = [];
  for (const start of [...graph.keys()].sort()) {
    const stack: { node: string; next: number }[] = [{ node: start, next: 0 }];
    const path = new Set([start]);
    while (stack.length > 0) {
      const top = stack.at(-1)!;
      const target = done.has(top.node) ? undefined : graph.get(top.node)?.[top.next++];
      if (target === undefined) {
        done.add(top.node);
        path.delete(top.node);
        stack.pop();
      } else if (path.has(target)) {
        const nodes = [...path];
        found.push(nodes.slice(nodes.indexOf(target)));
      } else if (!done.has(target)) {
        path.add(target);
        stack.push({ node: target, next: 0 });
      }
    }
  }
  return found;
}

function loadAssets(c: Context, input: Input): Map<string, { path: string; data: Uint8Array }> {
  const assets = new Map<string, { path: string; data: Uint8Array }>();
  const visit = (node: ViewNode, module: Module): void => {
    if (node.kind !== "element" || node.name !== "image") return;
    const arg = (node as ElementNode).args.find((a) => a.name === "source");
    const source = literalText(arg?.value);
    if (source === undefined || assets.has(source) || c.diagnostics.some(isError)) return;
    const data = input.readAsset(source);
    if (!data) return reportIn(c, module, arg!.span, "AXM4024", `asset '${source}' does not exist`, { expected: `a file at assets/${source}` });
    assets.set(source, { data, path: `assets/${sha256(data).slice(0, 12)}-${posix.basename(source)}` });
  };
  for (const [decl, module] of declarations(c)) {
    if (decl.kind === "component" || decl.kind === "page") walkView((decl as DeclOf<"page">).body, "", "", (n) => visit(n, module));
  }
  return assets;
}

/** Drops declarations no page can reach. Order is by address, so output is independent of file layout. */
function reachable(units: Map<string, IrUnit>, edges: Edge[]): IrUnit[] {
  const next = new Map<string, Set<string>>();
  for (const e of edges) {
    const from = unitAddress(e.from);
    if (!next.has(from)) next.set(from, new Set());
    next.get(from)!.add(unitAddress(e.to));
  }
  const kept = new Set<string>();
  const queue = [...units.keys()].filter((a) => /^(application|design|page)/.test(a));
  for (let a = queue.pop(); a !== undefined; a = queue.pop()) {
    if (kept.has(a)) continue;
    kept.add(a);
    queue.push(...(next.get(a) ?? []));
  }
  return [...units].filter(([a]) => kept.has(a)).sort(([a], [b]) => (a < b ? -1 : 1)).map(([, u]) => u);
}
