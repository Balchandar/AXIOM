import { type GraphDiff, unitAddress } from "./graph.ts";
import type { Compilation } from "./session.ts";

/** The source of one declaration that changed, line by line. */
export interface DeclarationDiff {
  address: string;
  module: string;
  lines: { sign: "+" | "-" | " "; text: string }[];
}

/**
 * The program text behind a graph diff. Only declarations whose meaning changed are included, so code
 * that moved between files, and the imports that follow from it, is left out.
 */
export function sourceDiff(before: Compilation, after: Compilation, diff: GraphDiff): DeclarationDiff[] {
  const addresses = new Set([...diff.added, ...diff.removed, ...diff.changed].map(unitAddress));
  const source = (c: Compilation, address: string) => {
    const l = c.locations.get(address);
    return l && { module: l.module, start: l.span.start, lines: c.sources.get(l.module)!.slice(l.span.start, l.span.end).split("\n") };
  };
  return [...addresses].map((address) => {
    const old = source(before, address), now = source(after, address);
    const place = now ?? old!;
    return { address, module: place.module, start: place.start, lines: lineDiff(old?.lines ?? [], now?.lines ?? []) };
  }).sort((a, b) => (a.module < b.module ? -1 : a.module > b.module ? 1 : a.start - b.start)).map(({ start: _, ...d }) => d);
}

/** A shortest line diff, by longest common subsequence. Declarations are small enough for the table. */
function lineDiff(old: string[], now: string[]): DeclarationDiff["lines"] {
  const common = Array.from({ length: old.length + 1 }, () => new Array<number>(now.length + 1).fill(0));
  for (let i = old.length - 1; i >= 0; i--) {
    for (let j = now.length - 1; j >= 0; j--) common[i]![j] = old[i] === now[j] ? common[i + 1]![j + 1]! + 1 : Math.max(common[i + 1]![j]!, common[i]![j + 1]!);
  }
  const lines: DeclarationDiff["lines"] = [];
  let i = 0, j = 0;
  while (i < old.length || j < now.length) {
    if (i < old.length && j < now.length && old[i] === now[j]) lines.push({ sign: " ", text: (j++, old[i++]!) });
    else if (i < old.length && (j === now.length || common[i + 1]![j]! >= common[i]![j + 1]!)) lines.push({ sign: "-", text: old[i++]! });
    else lines.push({ sign: "+", text: now[j++]! });
  }
  return lines;
}
