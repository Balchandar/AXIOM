import type { Decl, ElementNode, Expr, Module, ViewNode } from "./ast.ts";
import { declAddress, walkView } from "./ast.ts";
import type { Edge } from "./checker.ts";
import type { Span } from "./diagnostics.ts";
import { canonical, sha256 } from "./hash.ts";
import { printExpr, printParams, printStatement } from "./printer.ts";
import { showTypeRef } from "./symbols.ts";
import { LANGUAGE_VERSION } from "./version.ts";

/** A semantic node. Its address is its identity; its hash covers its meaning. */
export interface GraphNode {
  address: string;
  kind: string;
  parent?: string;
  type?: string;
  props: Record<string, string>;
  /** Position among siblings, for ordered content. */
  order?: number;
}

export interface SemanticGraph {
  language: string;
  nodes: GraphNode[];
  edges: Edge[];
  hash: string;
}

/** Where a node lives in source. Kept outside the graph, which is independent of formatting. */
export interface Location {
  module: string;
  span: Span;
  parent?: string;
  props: Map<string, Span>;
  values?: Map<string, Expr>;
  element?: ElementNode;
  bodySpan?: Span;
  /** Offset at which a page's or component's first child may be placed. */
  contentStart?: number;
}

interface GraphUnit {
  address: string;
  nodes: GraphNode[];
  locations: Map<string, Location>;
  hash: string;
}

/** Syntax trees are immutable and reused while their file is unchanged, so their graph part is too. */
const graphUnits = new WeakMap<Decl, GraphUnit>();
const edgeHashes = new WeakMap<Edge[], string>();

function graphUnit(decl: Decl, module: string): GraphUnit {
  let unit = graphUnits.get(decl);
  if (!unit) {
    const nodes: GraphNode[] = [];
    const locations = new Map<string, Location>();
    addDeclaration(decl, module, nodes, locations);
    nodes.sort((a, b) => compare(a.address, b.address));
    unit = { address: declAddress(decl), nodes, locations, hash: sha256(canonical(nodes)) };
    graphUnits.set(decl, unit);
  }
  return unit;
}

/**
 * Assembles the graph from its declarations. `edges` holds each declaration's outgoing edges in
 * canonical order. The graph hash is a hash over declaration hashes, ordered by address, so it does
 * not depend on which module holds a declaration.
 */
export function buildGraph(modules: Module[], edges: ReadonlyMap<Decl, Edge[]>): { graph: SemanticGraph; locations: Map<string, Location> } {
  const units = modules.flatMap((m) => m.decls.map((d) => ({ unit: graphUnit(d, m.path), edges: edges.get(d) ?? [] })));
  units.sort((a, b) => compare(a.unit.address, b.unit.address));
  const parts = units.map(({ unit, edges }) => {
    let hash = edgeHashes.get(edges);
    if (hash === undefined) edgeHashes.set(edges, (hash = sha256(canonical(edges))));
    return [unit.address, unit.hash, hash];
  });
  return {
    graph: {
      language: LANGUAGE_VERSION,
      nodes: units.flatMap((u) => u.unit.nodes),
      edges: units.flatMap((u) => u.edges),
      hash: sha256(canonical({ language: LANGUAGE_VERSION, parts })),
    },
    locations: new Map(units.flatMap((u) => [...u.unit.locations])),
  };
}

const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

function addDeclaration(decl: Decl, module: string, nodes: GraphNode[], locations: Map<string, Location>): void {
  const address = declAddress(decl);
  const add = (node: GraphNode, span: Span, props: [string, Expr][] = [], extra: Partial<Location> = {}): void => {
    for (const [name, value] of props) node.props[name] = printExpr(value);
    nodes.push(node);
    locations.set(node.address, { module, span, ...(node.parent !== undefined && { parent: node.parent }), props: new Map(props.map(([n, v]) => [n, v.span])), values: new Map(props), ...extra });
  };
  const self = (props: Record<string, string>, editable: [string, Expr][] = [], extra: Partial<Location> = {}): void =>
    add({ address, kind: decl.kind, props }, decl.span, editable, extra);

  switch (decl.kind) {
    case "application":
      return self({}, decl.props.map((p) => [p.name!, p.value]));
    case "design":
      self({});
      for (const t of decl.tokens) add({ address: `design.${t.category}.${t.name}`, kind: "token", parent: address, props: {} }, t.span, [["value", t.value]]);
      return;
    case "record":
      self({});
      decl.fields.forEach((f, order) => add({ address: `${address}.${f.name}`, kind: "field", parent: address, type: showTypeRef(f.type), props: {}, order }, f.span));
      return;
    case "enum":
      self({});
      decl.variants.forEach((v, order) => add({ address: `${address}.${v.name}`, kind: "variant", parent: address, props: { fields: printParams(v.fields) }, order }, v.span));
      return;
    case "function":
      return self({ params: printParams(decl.params), result: showTypeRef(decl.result) }, [["body", decl.body]]);
    case "state":
      self({});
      for (const f of decl.fields) {
        add({ address: `${address}.${f.name}`, kind: f.derived ? "derived" : "cell", parent: address, type: showTypeRef(f.type), props: {} }, f.span, [["value", f.value]]);
      }
      return;
    case "resource": {
      const editable: [string, Expr][] = [["url", decl.url]];
      if (decl.body) editable.push(["body", decl.body]);
      if (decl.success) editable.push([`on success(${decl.success.param})`, decl.success.handler]);
      if (decl.failure) editable.push([`on failure(${decl.failure.param})`, decl.failure.handler]);
      return self({ params: printParams(decl.params), type: showTypeRef(decl.type), method: decl.method }, editable);
    }
    case "transition":
      return self({ params: printParams(decl.params), body: decl.body.map(printStatement).join("\n") });
    case "component":
      self({ params: printParams(decl.params) }, [], { bodySpan: decl.bodySpan });
      break;
    case "page":
      self({}, [["path", decl.path], ["title", decl.title], ...decl.enter.map((e, i): [string, Expr] => [`on enter[${i}]`, e])], { bodySpan: decl.bodySpan, contentStart: (decl.enter.at(-1) ?? decl.title).span.end });
      break;
  }

  const order = new Map<string, number>();
  walkView(decl.body, address, address, (node, at, parent) => {
    if (node.kind === "style" || node.kind === "on") return;
    const index = order.get(parent) ?? 0;
    order.set(parent, index + 1);
    const extra: Partial<Location> = node.kind === "element" ? { element: node, ...(node.bodySpan && { bodySpan: node.bodySpan }) } : {};
    add({ address: at, kind: node.kind === "element" ? node.name : node.kind, parent, props: {}, order: index }, node.span, viewProps(node), extra);
  });
}

/** Named expressions of a view node: arguments, styles and event handlers. */
export function viewProps(node: ViewNode): [string, Expr][] {
  switch (node.kind) {
    case "if": return [["test", node.test]];
    case "match": return [["subject", node.subject]];
    case "for": return [["list", node.list], ["key", node.key]];
    case "element":
      return [
        ...node.args.map((a, i): [string, Expr] => [a.name ?? String(i), a.value]),
        ...node.body.flatMap((n): [string, Expr][] => {
          if (n.kind === "on") return [[`on ${n.event}${n.param === undefined ? "" : `(${n.param})`}`, n.handler]];
          if (n.kind !== "style") return [];
          const v = n.variant;
          const prefix = { base: "style", hover: "style hover", below: `style below ${v.kind === "below" ? v.breakpoint : ""}`, when: `style when ${v.kind === "when" ? printExpr(v.test) : ""}` }[v.kind];
          return n.props.map((p): [string, Expr] => [`${prefix}.${p.name}`, p.value]);
        }),
      ];
    default: return [];
  }
}

/** The declaration that contains an address: `state.A.b` -> `state.A`, `design.color.x` -> `design`. */
export function unitAddress(address: string): string {
  if (address === "design" || address.startsWith("design.")) return "design";
  return /^\w+\.\w+/.exec(address)?.[0] ?? address;
}

export interface GraphDiff {
  added: string[];
  removed: string[];
  changed: string[];
}

export function diffGraphs(before: SemanticGraph, after: SemanticGraph): GraphDiff {
  const old = new Map(before.nodes.map((n) => [n.address, canonical(n)]));
  const now = new Map(after.nodes.map((n) => [n.address, canonical(n)]));
  return {
    added: [...now.keys()].filter((a) => !old.has(a)),
    removed: [...old.keys()].filter((a) => !now.has(a)),
    changed: [...now].filter(([a, h]) => old.has(a) && old.get(a) !== h).map(([a]) => a),
  };
}

/** The type and properties of a node, as shown to a reader. */
export function nodeFacts(node: GraphNode): Map<string, string> {
  return new Map([...(node.type === undefined ? [] : [["type", node.type] as const]), ...Object.entries(node.props)].filter(([, value]) => value !== ""));
}

/** What differs between two versions of a node. A value is missing on the side that lacks the property. */
export function nodeChanges(old: GraphNode, now: GraphNode): { name: string; from?: string; to?: string }[] {
  const facts = (n: GraphNode) => new Map([...nodeFacts(n), ["kind of node", n.kind], ["parent", n.parent ?? "none"], ["position", String(n.order ?? 0)]]);
  const before = facts(old), after = facts(now);
  return [...new Set([...before.keys(), ...after.keys()])].filter((name) => before.get(name) !== after.get(name)).map((name) => {
    const from = before.get(name), to = after.get(name);
    return { name, ...(from !== undefined && { from }), ...(to !== undefined && { to }) };
  });
}

/** Unchanged nodes that depend on something the diff added, removed or changed, in address order. */
export function affectedBy(before: SemanticGraph, after: SemanticGraph, diff: GraphDiff): string[] {
  const touched = [...diff.added, ...diff.removed, ...diff.changed];
  const affected = new Set([...touched.flatMap((a) => dependents(after, a)), ...diff.removed.flatMap((a) => dependents(before, a))]);
  for (const a of touched) affected.delete(a);
  return [...affected].sort(compare);
}

/**
 * Edges along which a change of value or meaning travels. The others (`writes`, `dispatches`,
 * `requests`, `navigates`) name a declaration without observing it: a link does not change when the
 * page it leads to does. Those count as dependents only of the target itself.
 */
const FLOWS: ReadonlySet<Edge["kind"]> = new Set(["reads", "calls", "renders", "uses-type", "uses-token"]);

/** Nodes that depend on `target`, directly or through other nodes, in address order. */
export function dependents(graph: SemanticGraph, target: string): string[] {
  const flows = new Map<string, string[]>();
  const link = (to: string, from: string) => void (flows.get(to)?.push(from) ?? flows.set(to, [from]));
  for (const e of graph.edges) if (FLOWS.has(e.kind)) link(e.to, e.from);
  const isGroup = (address: string) => /^(state|design)\b/.test(address);
  // What the nodes inside a component or page use is, to others, part of the declaration.
  for (const n of graph.nodes) if (unitAddress(n.address) !== n.address && !isGroup(n.address)) link(n.address, unitAddress(n.address));
  const targets = new Set([target, ...graph.nodes.filter((n) => n.parent === target && isGroup(target)).map((n) => n.address)]);
  const found = new Set(graph.edges.filter((e) => !FLOWS.has(e.kind) && targets.has(e.to)).map((e) => e.from));
  const visited = new Set<string>();
  const queue = [...targets];
  for (let next = queue.pop(); next !== undefined; next = queue.pop()) {
    if (visited.has(next)) continue;
    visited.add(next);
    for (const from of flows.get(next) ?? []) {
      found.add(from);
      queue.push(from);
    }
  }
  for (const t of targets) found.delete(t);
  return [...found].sort(compare);
}
