import type { Span } from "./diagnostics.ts";

export interface Name extends Span {
  text: string;
}

export interface TypeRef {
  name: string;
  args: TypeRef[];
  span: Span;
}

export interface Arg {
  name?: string;
  value: Expr;
  span: Span;
}

export interface Pattern {
  /** `_`, `none`, `some`, `idle`, `loading`, `ready`, `failed` or an enum variant name. */
  tag: string;
  binds: string[];
  span: Span;
}

export interface Arm<Body> {
  pattern: Pattern;
  body: Body;
}

export type Expr = { span: Span } & (
  | { kind: "number"; value: number }
  | { kind: "boolean"; value: boolean }
  | { kind: "none" }
  | { kind: "text"; parts: (string | Expr)[] }
  | { kind: "dimension"; value: number; unit: string }
  | { kind: "color"; value: string }
  | { kind: "name"; name: string }
  | { kind: "member"; object: Expr; name: string }
  | { kind: "call"; callee: Expr; args: Arg[] }
  | { kind: "list"; items: Expr[] }
  | { kind: "unary"; op: "!" | "-"; operand: Expr }
  | { kind: "binary"; op: string; left: Expr; right: Expr }
  | { kind: "if"; test: Expr; then: Expr; else: Expr }
  | { kind: "match"; subject: Expr; arms: Arm<Expr>[] }
  | { kind: "lambda"; param: string; body: Expr }
  | { kind: "with"; object: Expr; args: Arg[] }
);

export type Statement = { span: Span } & (
  | { kind: "require"; test: Expr }
  | { kind: "set"; state: string; field: string; value: Expr }
  | { kind: "request"; resource: string; args: Arg[] }
  | { kind: "navigate"; to: Expr }
  | { kind: "if"; test: Expr; then: Statement[]; else: Statement[] }
  | { kind: "match"; subject: Expr; arms: Arm<Statement[]>[] }
);

export interface ElementNode {
  kind: "element";
  name: string;
  alias?: string;
  args: Arg[];
  body: ViewNode[];
  span: Span;
  /** End of `name@alias`, where an argument list would go. */
  headEnd: number;
  /** Just inside the opening parenthesis, when there is an argument list. */
  argsAt?: number;
  /** Where a first or last child may be spliced; absent when the element has no `{ }` body. */
  bodySpan?: Span;
}

export type ViewNode =
  | ElementNode
  | { kind: "style"; variant: StyleVariant; props: Arg[]; span: Span }
  | { kind: "on"; event: string; param?: string; handler: Expr; span: Span }
  | { kind: "if"; test: Expr; then: ViewNode[]; else: ViewNode[]; span: Span }
  | { kind: "for"; item: string; list: Expr; key: Expr; body: ViewNode[]; span: Span }
  | { kind: "match"; subject: Expr; arms: Arm<ViewNode[]>[]; span: Span }
  | { kind: "slot"; span: Span };

export type StyleVariant =
  | { kind: "base" }
  | { kind: "hover" }
  | { kind: "below"; breakpoint: string }
  | { kind: "when"; test: Expr };

export interface Param {
  name: string;
  type: TypeRef;
  span: Span;
}

export interface Import {
  names: Name[];
  path: string;
  span: Span;
}

interface DeclBase {
  name: string;
  span: Span;
  nameSpan: Span;
}

export type Decl = DeclBase &
  (
    | { kind: "application"; props: Arg[] }
    | { kind: "design"; tokens: { category: string; name: string; value: Expr; span: Span }[] }
    | { kind: "record"; fields: Param[] }
    | { kind: "enum"; variants: { name: string; fields: Param[]; span: Span }[] }
    | { kind: "function"; params: Param[]; result: TypeRef; body: Expr }
    | {
        kind: "state";
        fields: { name: string; type: TypeRef; value: Expr; derived: boolean; span: Span }[];
      }
    | {
        kind: "resource";
        params: Param[];
        type: TypeRef;
        method: "get" | "post";
        url: Expr;
        body?: Expr;
        success?: { param: string; handler: Expr };
        failure?: { param: string; handler: Expr };
      }
    | { kind: "transition"; params: Param[]; body: Statement[] }
    | { kind: "component"; params: Param[]; body: ViewNode[]; bodySpan: Span }
    | { kind: "page"; path: Expr; title: Expr; enter: Expr[]; body: ViewNode[]; bodySpan: Span }
  );

export type DeclOf<K extends Decl["kind"]> = Extract<Decl, { kind: K }>;

export interface Module {
  path: string;
  imports: Import[];
  decls: Decl[];
}

/** Address prefix of a declaration, e.g. `component.UserRow`. `design` is a singleton. */
export function declAddress(decl: Decl): string {
  return decl.kind === "design" ? "design" : `${decl.kind}.${decl.name}`;
}

/**
 * Assigns every view node its stable address and visits it.
 * An aliased node is addressed by `<declaration>@alias`, so moving it does not change its identity;
 * an unaliased node is addressed by its position among siblings of the same kind.
 */
export function walkView(
  nodes: ViewNode[],
  parent: string,
  decl: string,
  visit: (node: ViewNode, address: string, parent: string) => void,
): void {
  const counts = new Map<string, number>();
  for (const node of nodes) {
    const label = node.kind === "element" ? node.name : node.kind;
    const index = counts.get(label) ?? 0;
    counts.set(label, index + 1);
    const address =
      node.kind === "element" && node.alias !== undefined
        ? `${decl}@${node.alias}`
        : `${parent}/${label}[${index}]`;
    visit(node, address, parent);
    if (node.kind === "element" || node.kind === "for") walkView(node.body, address, decl, visit);
    else if (node.kind === "if") {
      walkView(node.then, `${address}/then`, decl, visit);
      walkView(node.else, `${address}/else`, decl, visit);
    } else if (node.kind === "match") {
      for (const arm of node.arms) walkView(arm.body, `${address}/${arm.pattern.tag}`, decl, visit);
    }
  }
}
