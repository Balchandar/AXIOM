import type { Span } from "./diagnostics.ts";

export type TokenKind = "ident" | "number" | "dimension" | "color" | "string" | "punct" | "eof";

export interface StringPart {
  /** Literal text with escapes resolved, or the source range of an interpolated expression. */
  text?: string;
  range?: Span;
}

export interface Token extends Span {
  kind: TokenKind;
  text: string;
  value?: number;
  unit?: string;
  parts?: StringPart[];
}

export class SyntaxFailure extends Error {
  code: string;
  span: Span;
  expected: string | undefined;
  actual: string | undefined;
  constructor(code: string, message: string, span: Span, expected?: string, actual?: string) {
    super(message);
    this.code = code;
    this.span = span;
    this.expected = expected;
    this.actual = actual;
  }
}

export const UNITS = ["px", "rem", "em", "%", "vh", "vw"] as const;

const PUNCT = [
  "=>", "->", "==", "!=", "<=", ">=", "&&", "||",
  "{", "}", "(", ")", "[", "]", "<", ">", ":", ",", ".", "=", "+", "-", "*", "/", "!", "@", "_",
];
const IDENT = /[A-Za-z][A-Za-z0-9_]*/y;
const NUMBER = /\d+(?:\.\d+)?/y;
const UNIT = /(?:px|rem|em|vh|vw)(?![A-Za-z0-9_])|%/y;
const COLOR = /#[0-9A-Fa-f]+/y;
const TRIVIA = /(?:\s+|\/\/[^\n]*)*/y;

/** Tokenizes `text[from, to)`. Offsets are absolute so interpolated expressions keep real locations. */
export function lex(text: string, from = 0, to = text.length): Token[] {
  const tokens: Token[] = [];
  let i = from;
  const match = (re: RegExp): string | undefined => {
    re.lastIndex = i;
    const m = re.exec(text);
    return m && i + m[0].length <= to ? m[0] : undefined;
  };
  for (;;) {
    TRIVIA.lastIndex = i;
    i = Math.min(to, i + (TRIVIA.exec(text)?.[0].length ?? 0));
    if (i >= to) break;
    const start = i;
    let raw = match(IDENT);
    if (raw !== undefined) {
      i += raw.length;
      tokens.push({ kind: "ident", text: raw, start, end: i });
      continue;
    }
    raw = match(NUMBER);
    if (raw !== undefined) {
      i += raw.length;
      if (!Number.isFinite(Number(raw))) throw new SyntaxFailure("AXM1002", "number is out of range", { start, end: i });
      const unit = match(UNIT);
      if (unit !== undefined) i += unit.length;
      else if (match(IDENT) !== undefined) {
        throw new SyntaxFailure("AXM1002", "malformed number", { start, end: i + 1 }, `a number or a dimension (${UNITS.join(", ")})`, text.slice(start, i + 1));
      }
      const token: Token = { kind: unit ? "dimension" : "number", text: text.slice(start, i), start, end: i, value: Number(raw) };
      if (unit !== undefined) token.unit = unit;
      tokens.push(token);
      continue;
    }
    raw = match(COLOR);
    if (raw !== undefined) {
      i += raw.length;
      if (raw.length !== 4 && raw.length !== 7) {
        throw new SyntaxFailure("AXM1003", "malformed color", { start, end: i }, "#RGB or #RRGGBB", raw);
      }
      tokens.push({ kind: "color", text: raw, start, end: i });
      continue;
    }
    if (text[i] === '"') {
      const { end, parts } = scanString(text, i, to);
      i = end;
      tokens.push({ kind: "string", text: text.slice(start, end), start, end, parts });
      continue;
    }
    const p = PUNCT.find((c) => text.startsWith(c, i) && i + c.length <= to);
    if (p === undefined) {
      const ch = String.fromCodePoint(text.codePointAt(i)!);
      throw new SyntaxFailure("AXM1001", `unexpected character '${ch}'`, { start, end: i + ch.length });
    }
    i += p.length;
    tokens.push({ kind: "punct", text: p, start, end: i });
  }
  tokens.push({ kind: "eof", text: "end of input", start: to, end: to });
  return tokens;
}

function scanString(text: string, open: number, to: number): { end: number; parts: StringPart[] } {
  const parts: StringPart[] = [];
  let buffer = "";
  let i = open + 1;
  const unterminated = () =>
    new SyntaxFailure("AXM1004", "unterminated string", { start: open, end: Math.min(i, to) }, 'closing "');
  const flush = () => {
    if (buffer !== "") parts.push({ text: buffer });
    buffer = "";
  };
  while (i < to) {
    const c = text[i]!;
    if (c === '"') {
      flush();
      return { end: i + 1, parts };
    }
    if (c === "\n") throw unterminated();
    if (c === "\\") {
      const next = text[i + 1] ?? "";
      const escapes: Record<string, string> = { n: "\n", t: "\t", '"': '"', "\\": "\\", "{": "{", "}": "}" };
      const value = Object.hasOwn(escapes, next) ? escapes[next] : undefined;
      if (value === undefined) {
        throw new SyntaxFailure("AXM1005", "unknown escape sequence", { start: i, end: i + 2 }, '\\n \\t \\" \\\\ \\{ \\}', `\\${next}`);
      }
      buffer += value;
      i += 2;
      continue;
    }
    if (c === "{") {
      flush();
      const start = i + 1;
      i = skipInterpolation(text, start, to);
      if (i >= to) throw unterminated();
      parts.push({ range: { start, end: i } });
      i++;
      continue;
    }
    buffer += c;
    i++;
  }
  throw unterminated();
}

/** Offset of the `}` closing an interpolation, honouring nested braces and strings. */
function skipInterpolation(text: string, from: number, to: number): number {
  let depth = 0;
  for (let i = from; i < to; i++) {
    const c = text[i];
    if (c === "\n") return to;
    if (c === '"') i = scanString(text, i, to).end - 1;
    else if (c === "{") depth++;
    else if (c === "}" && depth-- === 0) return i;
  }
  return to;
}
