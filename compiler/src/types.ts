/** Semantic types. Records and enums are nominal; everything else is structural. */
export type Type =
  | { k: "text" | "number" | "boolean" | "event" | "route" | "never" | "error" }
  | { k: "list" | "optional" | "remote"; of: Type }
  | { k: "record" | "enum"; name: string };

export const TEXT: Type = { k: "text" };
export const NUMBER: Type = { k: "number" };
export const BOOLEAN: Type = { k: "boolean" };
export const EVENT: Type = { k: "event" };
export const ROUTE: Type = { k: "route" };
/** The element type of `[]` and `none`; assignable to every type. */
export const NEVER: Type = { k: "never" };
/** The type of an expression already reported as invalid; suppresses follow-on errors. */
export const ERROR: Type = { k: "error" };

export function showType(t: Type): string {
  switch (t.k) {
    case "list": return `List<${showType(t.of)}>`;
    case "optional": return `Optional<${showType(t.of)}>`;
    case "remote": return `Remote<${showType(t.of)}>`;
    case "record":
    case "enum": return t.name;
    case "never": return "nothing";
    case "error": return "<invalid>";
    default: return t.k[0]!.toUpperCase() + t.k.slice(1);
  }
}

export function assignable(from: Type, to: Type): boolean {
  if (from.k === "error" || to.k === "error" || from.k === "never") return true;
  if ("of" in from && "of" in to) return from.k === to.k && assignable(from.of, to.of);
  if ("name" in from && "name" in to) return from.k === to.k && from.name === to.name;
  return from.k === to.k;
}

/** Least type both branches are assignable to, if there is one. */
export function join(a: Type, b: Type): Type | undefined {
  if (assignable(a, b)) return b;
  if (assignable(b, a)) return a;
  if ("of" in a && "of" in b && a.k === b.k) {
    const of = join(a.of, b.of);
    return of && { k: a.k, of };
  }
  return undefined;
}

/** Data types can be stored in state, decoded from JSON and compared for equality. */
export function isData(t: Type): boolean {
  if (t.k === "event" || t.k === "route" || t.k === "remote") return false;
  return "of" in t ? isData(t.of) : true;
}
