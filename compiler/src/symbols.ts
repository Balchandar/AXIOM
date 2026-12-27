import { type Decl, type DeclOf, type Expr, type Module, type TypeRef, type ViewNode, declAddress } from "./ast.ts";
import { semanticHash } from "./hash.ts";
import type { RouteSegment } from "./ir.ts";

export interface Symbol {
  decl: Decl;
  module: Module;
}

/**
 * Every declaration of the program by name. Names are unique across the whole application, which
 * is what makes `component.UserRow` a stable address regardless of the file that holds it.
 */
export class SymbolTable {
  readonly byName = new Map<string, Symbol>();
  readonly design: DeclOf<"design"> | undefined;
  readonly application: DeclOf<"application"> | undefined;
  private roots = new Map<string, readonly string[]>();
  private hashes = new Map<string, string>();

  constructor(modules: Module[]) {
    for (const module of modules) {
      for (const decl of module.decls) {
        if (decl.kind === "design") this.design ??= decl;
        else if (decl.kind === "application") this.application ??= decl;
        else if (!this.byName.has(decl.name)) this.byName.set(decl.name, { decl, module });
      }
    }
  }

  token(category: string, name: string): Expr | undefined {
    return this.design?.tokens.find((t) => t.category === category && t.name === name)?.value;
  }

  /**
   * Hash of what a dependent may observe through `key`. Incremental checking re-checks a declaration
   * only when one of the interfaces it actually consulted has changed.
   */
  interfaceHash(key: string): string {
    let hash = this.hashes.get(key);
    if (hash === undefined) {
      hash = semanticHash({ interface: this.interfaceOf(key) });
      this.hashes.set(key, hash);
    }
    return hash;
  }

  private interfaceOf(key: string): unknown {
    if (key === "application.network") return this.application?.props.find((p) => p.name === "network");
    if (key === "design") return this.design?.tokens.map((t) => [t.category, t.name]);
    if (key.startsWith("token:")) return this.token(...(key.slice(6).split(".") as [string, string]));
    const [name, field] = key.split(".") as [string, string | undefined];
    const decl = this.byName.get(name)?.decl;
    if (!decl) return undefined;
    switch (decl.kind) {
      case "state": {
        if (field === undefined) return ["state", decl.fields.map((f) => f.name)];
        const f = decl.fields.find((x) => x.name === field);
        return f && [f.type, f.derived];
      }
      case "record": return ["record", decl.fields];
      case "enum": return ["enum", decl.variants];
      case "function": return ["function", decl.params, decl.result];
      case "resource": return ["resource", decl.params, decl.type];
      case "transition": return ["transition", decl.params];
      case "page": return ["page", routeOf(decl.path).segments];
      case "component": return ["component", decl.params, this.rootsOf(name), hasSlot(decl.body)];
      default: return undefined;
    }
  }

  /** Element kinds a component can place directly into its container. */
  rootsOf(component: string): readonly string[] {
    const known = this.roots.get(component);
    if (known) return known;
    this.roots.set(component, []); // a recursive component is reported separately
    const decl = this.byName.get(component)?.decl;
    const roots = decl?.kind === "component" ? [...new Set(this.rootsIn(decl.body))].sort() : [];
    this.roots.set(component, roots);
    return roots;
  }

  rootsIn(nodes: ViewNode[]): string[] {
    return nodes.flatMap((n) => {
      switch (n.kind) {
        case "element": return this.byName.get(n.name)?.decl.kind === "component" ? this.rootsOf(n.name) : [n.name];
        case "for": return this.rootsIn(n.body);
        case "if": return this.rootsIn([...n.then, ...n.else]);
        case "match": return n.arms.flatMap((a) => this.rootsIn(a.body));
        case "slot": return ["slot"];
        default: return [];
      }
    });
  }
}

export function hasSlot(nodes: ViewNode[]): boolean {
  return nodes.some((n) => {
    switch (n.kind) {
      case "slot": return true;
      case "element":
      case "for": return hasSlot(n.body);
      case "if": return hasSlot(n.then) || hasSlot(n.else);
      case "match": return n.arms.some((a) => hasSlot(a.body));
      default: return false;
    }
  });
}

/** Splits a page path into segments. A parameter must fill a whole segment. */
export function routeOf(path: Expr): { segments: RouteSegment[]; error?: string } {
  if (path.kind !== "text") return { segments: [], error: "a path string" };
  let source = "";
  for (const part of path.parts) {
    if (typeof part === "string") source += part;
    else if (part.kind === "name") source += `{${part.name}}`;
    else return { segments: [], error: "a parameter name inside { }" };
  }
  if (!source.startsWith("/")) return { segments: [], error: "a path starting with '/'" };
  if (source === "/") return { segments: [] };
  const segments: RouteSegment[] = [];
  for (const s of source.slice(1).split("/")) {
    const param = /^\{([A-Za-z]\w*)\}$/.exec(s);
    if (param) segments.push({ param: param[1]! });
    else if (/^(?!\.+$)[A-Za-z0-9._~-]+$/.test(s)) segments.push({ literal: s });
    else return { segments: [], error: "segments of letters, digits, '.', '_', '~', '-' or a single {parameter}" };
  }
  return { segments };
}

export function showTypeRef(t: TypeRef): string {
  return t.args.length > 0 ? `${t.name}<${t.args.map(showTypeRef).join(", ")}>` : t.name;
}

export { declAddress };
