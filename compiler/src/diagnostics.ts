/** Structured diagnostics. Codes are stable and documented in specification/AXIOM-LANGUAGE-SPEC.md. */

export interface Span {
  start: number;
  end: number;
}

export interface Position {
  line: number;
  column: number;
  offset: number;
}

export interface Diagnostic {
  code: string;
  severity: "error" | "warning";
  message: string;
  file: string;
  start: Position;
  end: Position;
  expected?: string;
  actual?: string;
  suggestion?: string;
}

export interface DiagnosticDetail {
  expected?: string;
  actual?: string;
  suggestion?: string | undefined;
}

export function positionAt(text: string, offset: number): Position {
  const at = Math.min(offset, text.length);
  let line = 1;
  let lineStart = 0;
  for (let i = text.indexOf("\n"); i !== -1 && i < at; i = text.indexOf("\n", i + 1)) {
    line++;
    lineStart = i + 1;
  }
  return { line, column: at - lineStart + 1, offset: at };
}

export function makeDiagnostic(
  file: string,
  text: string,
  span: Span,
  code: string,
  message: string,
  detail: DiagnosticDetail = {},
  severity: "error" | "warning" = "error",
): Diagnostic {
  const d: Diagnostic = {
    code,
    severity,
    message,
    file,
    start: positionAt(text, span.start),
    end: positionAt(text, span.end),
  };
  if (detail.expected !== undefined) d.expected = detail.expected;
  if (detail.actual !== undefined) d.actual = detail.actual;
  if (detail.suggestion !== undefined) d.suggestion = detail.suggestion;
  return d;
}

export function formatDiagnostic(d: Diagnostic): string {
  let out = `${d.file}:${d.start.line}:${d.start.column}: ${d.severity} ${d.code}: ${d.message}`;
  if (d.expected !== undefined) out += `\n  expected: ${d.expected}`;
  if (d.actual !== undefined) out += `\n  actual:   ${d.actual}`;
  if (d.suggestion !== undefined) out += `\n  help:     ${d.suggestion}`;
  return out;
}

/** Closest candidate by edit distance, or undefined when nothing is plausibly a typo. */
export function closest(name: string, candidates: Iterable<string>): string | undefined {
  let best: string | undefined;
  let bestDistance = Math.max(1, Math.floor(name.length / 3)) + 1;
  for (const candidate of candidates) {
    const d = editDistance(name.toLowerCase(), candidate.toLowerCase());
    if (d < bestDistance) {
      best = candidate;
      bestDistance = d;
    }
  }
  return best;
}

export function didYouMean(name: string, candidates: Iterable<string>): string | undefined {
  const c = closest(name, candidates);
  return c === undefined ? undefined : `did you mean '${c}'?`;
}

function editDistance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(
        row[j]! + 1,
        next[j - 1]! + 1,
        row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
    row = next;
  }
  return row[b.length]!;
}
