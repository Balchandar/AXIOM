import { createHash } from "node:crypto";

/**
 * Canonical serialization: JSON with object keys in code-unit order and `undefined` members dropped.
 * `skip` removes keys that carry no meaning, such as source spans.
 */
export function canonical(value: unknown, skip: (key: string) => boolean = () => false): string {
  if (Array.isArray(value)) return `[${value.map((v) => canonical(v, skip)).join(",")}]`;
  if (typeof value === "object" && value !== null) {
    const entries = Object.entries(value).filter(([k, v]) => v !== undefined && !skip(k));
    entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v, skip)}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

export function sha256(data: string | Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

const SPAN_KEYS = new Set(["span", "nameSpan", "bodySpan", "headEnd", "argsAt"]);
const isSpanKey = (key: string): boolean => SPAN_KEYS.has(key);

/** Hash of a syntax tree's meaning, independent of whitespace, comments and position. */
export function semanticHash(tree: object): string {
  let hash = semanticHashes.get(tree);
  if (hash === undefined) semanticHashes.set(tree, (hash = sha256(canonical(tree, isSpanKey))));
  return hash;
}
/** Syntax trees are immutable, so a tree kept from an earlier compilation keeps its hash. */
const semanticHashes = new WeakMap<object, string>();
