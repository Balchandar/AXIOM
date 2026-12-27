import type { Type } from "./types.ts";

/**
 * Typed intermediate representation. Invariants, established by the checker:
 *  - every name is resolved to a cell, a local or a declaration;
 *  - every implicit rule of the surface language (interpolation, defaults, patterns) is explicit;
 *  - design values are closed: a style value is CSS text over known custom properties;
 *  - no source spans, so a unit is a pure function of program meaning.
 */
export type IrExpr =
  | { op: "literal"; value: string | number | boolean | null }
  | { op: "concat"; parts: IrExpr[] }
  /** `state`: stored cell or resource status. `derived`: memoized computation. */
  | { op: "cell"; id: string; derived: boolean }
  /** `live` locals are read through a thunk because their value may change between updates. */
  | { op: "local"; name: string; live: boolean }
  | { op: "list"; items: IrExpr[] }
  | { op: "field"; object: IrExpr; name: string }
  | { op: "record"; fields: [string, IrExpr][] }
  | { op: "with"; object: IrExpr; fields: [string, IrExpr][] }
  | { op: "variant"; tag: string; fields: [string, IrExpr][] }
  | { op: "unary"; fn: "!" | "-"; operand: IrExpr }
  | { op: "binary"; fn: string; left: IrExpr; right: IrExpr }
  | { op: "equal"; negate: boolean; structural: boolean; left: IrExpr; right: IrExpr }
  | { op: "if"; test: IrExpr; then: IrExpr; else: IrExpr }
  | { op: "match"; subject: IrExpr; on: MatchKind; arms: IrArm<IrExpr>[] }
  | { op: "lambda"; param: string; body: IrExpr }
  | { op: "intrinsic"; fn: string; args: IrExpr[] }
  | { op: "call"; fn: string; args: IrExpr[] }
  | { op: "event"; transition: string; args: IrExpr[] }
  | { op: "route"; page: string; args: IrExpr[] };

export type MatchKind = "optional" | "tagged";

export interface IrArm<B> {
  /** `some`, `none`, a variant tag, or `_`. */
  tag: string;
  /** Local name and the payload field it reads; an empty field means the subject itself. */
  binds: { name: string; field: string }[];
  body: B;
}

export type IrStatement =
  | { op: "require"; test: IrExpr }
  | { op: "set"; cell: string; value: IrExpr }
  | { op: "request"; resource: string; args: IrExpr[] }
  | { op: "navigate"; to: IrExpr }
  | { op: "if"; test: IrExpr; then: IrStatement[]; else: IrStatement[] }
  | { op: "match"; subject: IrExpr; on: MatchKind; arms: IrArm<IrStatement[]>[] };

export interface StyleRule {
  className: string;
  /** CSS declarations in canonical property order. */
  base: [string, string][];
  hover: [string, string][];
  below: { breakpoint: string; props: [string, string][] }[];
  conditional: boolean;
}

export type IrView =
  | {
      op: "element";
      /** Primitive name from the catalog; the runtime contract of each is fixed. */
      element: string;
      props: [string, IrExpr][];
      style?: StyleRule;
      conditional: { rule: StyleRule; test: IrExpr }[];
      events: { event: string; param?: string; handler: IrExpr }[];
      children: IrView[];
    }
  | { op: "component"; name: string; args: [string, IrExpr][]; children?: IrView[] }
  | { op: "for"; item: string; list: IrExpr; key: IrExpr; body: IrView[] }
  | { op: "if"; test: IrExpr; then: IrView[]; else: IrView[] }
  | { op: "match"; subject: IrExpr; on: MatchKind; arms: IrArm<IrView[]>[] }
  | { op: "slot" };

/** Shape used by the runtime to decode untrusted JSON. */
export type Shape =
  | "text" | "number" | "boolean"
  | { list: Shape }
  | { optional: Shape }
  | { ref: string };

export type ShapeDef = { record: Record<string, Shape> } | { enum: Record<string, Record<string, Shape>> };

export type IrUnit =
  | { kind: "application"; name: string; id: string; version: string; title: string; locale: string; network: string[] }
  | { kind: "design"; name: "design"; tokens: { category: string; name: string; css: string }[] }
  | { kind: "record" | "enum"; name: string; shape: ShapeDef }
  | { kind: "function"; name: string; params: string[]; body: IrExpr }
  | { kind: "state"; name: string; cells: { id: string; initial: IrExpr }[]; derived: { id: string; reads: { id: string; derived: boolean }[]; value: IrExpr }[] }
  | {
      kind: "resource"; name: string; params: string[]; method: "get" | "post"; url: IrExpr; body?: IrExpr; shape: Shape;
      success?: { param: string; handler: IrExpr }; failure?: { param: string; handler: IrExpr };
    }
  | { kind: "transition"; name: string; params: string[]; body: IrStatement[] }
  | { kind: "component"; name: string; params: string[]; body: IrView[] }
  | { kind: "page"; name: string; path: RouteSegment[]; params: string[]; title: IrExpr; enter: IrExpr[]; body: IrView[] };

export type RouteSegment = { literal: string } | { param: string };

export function shapeOf(t: Type): Shape {
  switch (t.k) {
    case "text":
    case "number":
    case "boolean": return t.k;
    case "list": return { list: shapeOf(t.of) };
    case "optional": return { optional: shapeOf(t.of) };
    case "record":
    case "enum": return { ref: t.name };
    default: throw new Error(`type ${t.k} has no data shape`);
  }
}
