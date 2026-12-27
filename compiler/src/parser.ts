import type { Arg, Arm, Decl, ElementNode, Expr, Import, Module, Name, Param, Pattern, Statement, StyleVariant, TypeRef, ViewNode } from "./ast.ts";
import { type Diagnostic, type Span, didYouMean, makeDiagnostic } from "./diagnostics.ts";
import { SyntaxFailure, type Token, lex } from "./lexer.ts";

const RESERVED = new Set(["if", "then", "else", "match", "for", "in", "true", "false", "none", "with"]);
const DECLARATIONS = ["application", "design", "record", "enum", "function", "state", "resource", "transition", "component", "page"];
const MAX_DEPTH = 100;
const PRECEDENCE: Record<string, number> = {
  "||": 1, "&&": 2, "==": 3, "!=": 3, "<": 4, "<=": 4, ">": 4, ">=": 4, "+": 5, "-": 5, "*": 6, "/": 6,
};

export function parseModule(path: string, text: string): { module: Module; diagnostics: Diagnostic[] } {
  const module: Module = { path, imports: [], decls: [] };
  const diagnostics: Diagnostic[] = [];
  const report = (e: unknown) => {
    if (!(e instanceof SyntaxFailure)) throw e;
    diagnostics.push(syntaxDiagnostic(path, text, e));
  };
  let parser: Parser;
  try {
    parser = new Parser(text, lex(text));
  } catch (e) {
    report(e);
    return { module, diagnostics };
  }
  while (!parser.atEnd()) {
    try {
      if (parser.is("import")) module.imports.push(parser.import());
      else module.decls.push(parser.decl());
    } catch (e) {
      report(e);
      parser.recover();
    }
  }
  return { module, diagnostics };
}

export function syntaxDiagnostic(path: string, text: string, e: SyntaxFailure): Diagnostic {
  return makeDiagnostic(path, text, e.span, e.code, e.message, {
    ...(e.expected !== undefined && { expected: e.expected }),
    ...(e.actual !== undefined && { actual: e.actual }),
  });
}

/** Parses a complete fragment; throws SyntaxFailure when it is malformed or has trailing input. */
export function parseFragment<T>(text: string, read: (p: Parser) => T): T {
  const parser = new Parser(text, lex(text));
  const result = read(parser);
  parser.expectEnd();
  return result;
}

export class Parser {
  private text: string;
  private tokens: Token[];
  private pos = 0;
  private depth = 0;

  constructor(text: string, tokens: Token[]) {
    this.text = text;
    this.tokens = tokens;
  }

  // ---- token helpers ----

  private peek(ahead = 0): Token {
    return this.tokens[Math.min(this.pos + ahead, this.tokens.length - 1)]!;
  }
  atEnd(): boolean {
    return this.peek().kind === "eof";
  }
  is(text: string, ahead = 0): boolean {
    const t = this.peek(ahead);
    return t.text === text && (t.kind === "punct" || t.kind === "ident");
  }
  private next(): Token {
    const t = this.peek();
    if (this.pos < this.tokens.length - 1) this.pos++;
    return t;
  }
  private accept(text: string): boolean {
    if (!this.is(text)) return false;
    this.pos++;
    return true;
  }
  private fail(expected: string, token = this.peek()): never {
    throw new SyntaxFailure("AXM1010", `expected ${expected}`, token, expected, token.kind === "eof" ? "end of input" : `'${token.text}'`);
  }
  private expect(text: string): Token {
    return this.is(text) ? this.next() : this.fail(`'${text}'`);
  }
  expectEnd(): void {
    if (!this.atEnd()) this.fail("end of input");
  }
  private ident(what: string): Token {
    const t = this.peek();
    if (t.kind !== "ident" || RESERVED.has(t.text)) this.fail(what);
    return this.next();
  }
  private from(start: number): Span {
    return { start, end: this.tokens[Math.max(0, this.pos - 1)]!.end };
  }
  private nested<T>(read: () => T): T {
    if (++this.depth > MAX_DEPTH) {
      throw new SyntaxFailure("AXM1011", `nesting exceeds ${MAX_DEPTH} levels`, this.peek());
    }
    try {
      return read();
    } finally {
      this.depth--;
    }
  }
  /** Items separated by optional commas, up to the closing token. */
  private until<T>(close: string, read: () => T): T[] {
    const items: T[] = [];
    while (!this.is(close)) {
      if (this.atEnd()) this.fail(`'${close}'`);
      items.push(read());
      this.accept(",");
    }
    this.next();
    return items;
  }
  /** Skips to the next top-level declaration after a syntax error. */
  recover(): void {
    this.depth = 0;
    while (!this.atEnd()) {
      const t = this.peek();
      const lineStart = t.start === 0 || this.text[t.start - 1] === "\n";
      if (lineStart && t.kind === "ident" && (DECLARATIONS.includes(t.text) || t.text === "import")) {
        return;
      }
      this.pos++;
    }
  }

  // ---- modules and declarations ----

  import(): Import {
    const start = this.expect("import").start;
    this.expect("{");
    const names = this.until("}", (): Name => {
      const t = this.ident("an imported name");
      return { text: t.text, start: t.start, end: t.end };
    });
    this.expect("from");
    return { names, path: this.plainString("a module path"), span: this.from(start) };
  }

  private plainString(what: string): string {
    const t = this.peek();
    if (t.kind !== "string" || t.parts!.some((p) => p.range)) this.fail(`${what} as a plain string`);
    this.next();
    return t.parts!.map((p) => p.text).join("");
  }

  decl(): Decl {
    const keyword = this.peek();
    if (keyword.kind !== "ident" || !DECLARATIONS.includes(keyword.text)) {
      const hint = didYouMean(keyword.text, DECLARATIONS);
      throw new SyntaxFailure("AXM1012", `expected a declaration${hint ? `; ${hint}` : ""}`, keyword, DECLARATIONS.join(", "), `'${keyword.text}'`);
    }
    this.next();
    const start = keyword.start;
    if (keyword.text === "design") {
      this.expect("{");
      const tokens = this.until("}", () => {
        const category = this.ident("a token category");
        const name = this.ident("a token name");
        this.expect("=");
        return { category: category.text, name: name.text, value: this.expr(), span: this.from(category.start) };
      });
      return { kind: "design", name: "design", nameSpan: keyword, tokens, span: this.from(start) };
    }
    const nameToken = this.ident(`a ${keyword.text} name`);
    const base = { name: nameToken.text, nameSpan: { start: nameToken.start, end: nameToken.end } };
    switch (keyword.text) {
      case "application": {
        this.expect("{");
        const props = this.until("}", () => this.property());
        return { kind: "application", ...base, props, span: this.from(start) };
      }
      case "record": {
        this.expect("{");
        const fields = this.until("}", () => this.param());
        return { kind: "record", ...base, fields, span: this.from(start) };
      }
      case "enum": {
        this.expect("{");
        const variants = this.until("}", () => {
          const v = this.ident("a variant name");
          return { name: v.text, fields: this.is("(") ? this.params() : [], span: this.from(v.start) };
        });
        return { kind: "enum", ...base, variants, span: this.from(start) };
      }
      case "function": {
        const params = this.params();
        this.expect(":");
        const result = this.type();
        this.expect("=");
        const body = this.expr();
        return { kind: "function", ...base, params, result, body, span: this.from(start) };
      }
      case "state": {
        this.expect("{");
        const fields = this.until("}", () => {
          const first = this.peek().start;
          const derived = this.is("derive") && this.peek(1).kind === "ident";
          if (derived) this.next();
          const name = this.ident("a state field name").text;
          this.expect(":");
          const type = this.type();
          this.expect("=");
          return { name, type, value: this.expr(), derived, span: this.from(first) };
        });
        return { kind: "state", ...base, fields, span: this.from(start) };
      }
      case "resource":
        return this.resource(start, base);
      case "transition": {
        const params = this.params();
        const body = this.statements();
        return { kind: "transition", ...base, params, body, span: this.from(start) };
      }
      case "component": {
        const params = this.params();
        const open = this.expect("{");
        const body = this.until("}", () => this.viewNode());
        return { kind: "component", ...base, params, body, bodySpan: this.from(open.start), span: this.from(start) };
      }
      default: {
        this.expect("at");
        if (this.peek().kind !== "string") this.fail("a route path string");
        const path = this.primary();
        const open = this.expect("{");
        this.expect("title");
        this.expect(":");
        const title = this.expr();
        const enter: Expr[] = [];
        while (this.is("on") && this.is("enter", 1)) {
          this.pos += 2;
          this.expect("->");
          enter.push(this.expr());
        }
        const body = this.until("}", () => this.viewNode());
        return { kind: "page", ...base, path, title, enter, body, bodySpan: this.from(open.start), span: this.from(start) };
      }
    }
  }

  private resource(start: number, base: { name: string; nameSpan: Span }): Decl {
    const params = this.is("(") ? this.params() : [];
    this.expect(":");
    const type = this.type();
    this.expect("{");
    const verb = this.peek();
    if (!this.is("get") && !this.is("post")) this.fail("'get' or 'post'");
    this.next();
    if (this.peek().kind !== "string") this.fail("a URL string");
    const decl: Extract<Decl, { kind: "resource" }> = {
      kind: "resource", ...base, params, type, method: verb.text as "get" | "post", url: this.primary(), span: { start, end: start },
    };
    if (this.accept("body")) {
      this.expect(":");
      decl.body = this.expr();
    }
    while (this.accept("on")) {
      const outcome = this.peek();
      if (!this.is("success") && !this.is("failure")) this.fail("'success' or 'failure'");
      this.next();
      const key = outcome.text as "success" | "failure";
      if (decl[key]) this.fail(`a single 'on ${key}' clause`, outcome);
      this.expect("(");
      const param = this.ident("a binding name").text;
      this.expect(")");
      this.expect("->");
      decl[key] = { param, handler: this.expr() };
    }
    this.expect("}");
    decl.span = this.from(start);
    return decl;
  }

  private params(): Param[] {
    this.expect("(");
    return this.until(")", () => this.param());
  }
  private param(): Param {
    const name = this.ident("a name");
    this.expect(":");
    const type = this.type();
    return { name: name.text, type, span: this.from(name.start) };
  }
  type(): TypeRef {
    return this.nested(() => {
      const name = this.ident("a type");
      const args = this.accept("<") ? this.until(">", () => this.type()) : [];
      return { name: name.text, args, span: this.from(name.start) };
    });
  }
  private property(): Arg {
    const name = this.ident("a property name");
    this.expect(":");
    const value = this.expr();
    return { name: name.text, value, span: this.from(name.start) };
  }

  // ---- statements ----

  private statements(): Statement[] {
    this.expect("{");
    return this.until("}", () => this.nested(() => this.statement()));
  }

  private statement(): Statement {
    const t = this.peek();
    const start = t.start;
    if (this.accept("require")) return { kind: "require", test: this.expr(), span: this.from(start) };
    if (this.accept("set")) {
      const state = this.ident("a state name").text;
      this.expect(".");
      const field = this.ident("a state field").text;
      this.expect("=");
      return { kind: "set", state, field, value: this.expr(), span: this.from(start) };
    }
    if (this.accept("request")) {
      const resource = this.ident("a resource name").text;
      return { kind: "request", resource, args: this.args(), span: this.from(start) };
    }
    if (this.accept("navigate")) return { kind: "navigate", to: this.expr(), span: this.from(start) };
    if (this.accept("if")) {
      const test = this.expr();
      const then = this.statements();
      const otherwise = this.accept("else") ? (this.is("if") ? [this.nested(() => this.statement())] : this.statements()) : [];
      return { kind: "if", test, then, else: otherwise, span: this.from(start) };
    }
    if (this.accept("match")) {
      const subject = this.expr();
      return { kind: "match", subject, arms: this.arms(() => this.statements()), span: this.from(start) };
    }
    return this.fail("a statement (require, set, request, navigate, if, match)");
  }

  private arms<B>(body: () => B): Arm<B>[] {
    this.expect("{");
    return this.until("}", () => {
      const pattern = this.pattern();
      this.expect("=>");
      return { pattern, body: body() };
    });
  }
  private pattern(): Pattern {
    const t = this.peek();
    if (!this.is("_") && !this.is("none")) this.ident("a pattern");
    else this.next();
    const binds = this.accept("(") ? this.until(")", () => (this.accept("_") ? "_" : this.ident("a binding name").text)) : [];
    return { tag: t.text, binds, span: this.from(t.start) };
  }

  // ---- views ----

  private view(): ViewNode[] {
    this.expect("{");
    return this.until("}", () => this.viewNode());
  }

  viewNode(): ViewNode {
    return this.nested(() => {
      const start = this.peek().start;
      if (this.is("style") && !this.is("(", 1)) return this.style();
      if (this.accept("on")) {
        const event = this.ident("an event name").text;
        const node: ViewNode = { kind: "on", event, handler: undefined as never, span: { start, end: start } };
        if (this.accept("(")) {
          node.param = this.ident("a binding name").text;
          this.expect(")");
        }
        this.expect("->");
        node.handler = this.expr();
        node.span = this.from(start);
        return node;
      }
      if (this.accept("if")) {
        const test = this.expr();
        const then = this.view();
        const otherwise = this.accept("else") ? (this.is("if") ? [this.viewNode()] : this.view()) : [];
        return { kind: "if", test, then, else: otherwise, span: this.from(start) };
      }
      if (this.accept("for")) {
        const item = this.ident("a binding name").text;
        this.expect("in");
        const list = this.expr();
        this.expect("key");
        const key = this.expr();
        return { kind: "for", item, list, key, body: this.view(), span: this.from(start) };
      }
      if (this.accept("match")) {
        const subject = this.expr();
        return { kind: "match", subject, arms: this.arms(() => this.view()), span: this.from(start) };
      }
      if (this.is("slot") && !this.is("(", 1)) {
        this.next();
        return { kind: "slot", span: this.from(start) };
      }
      return this.element();
    });
  }

  private element(): ElementNode {
    const name = this.ident("an element, a component, 'if', 'for', 'match', 'on', 'style' or 'slot'");
    const node: ElementNode = { kind: "element", name: name.text, args: [], body: [], span: name, headEnd: name.end };
    if (this.accept("@")) node.alias = this.ident("a node alias").text;
    node.headEnd = this.from(name.start).end;
    if (this.is("(")) {
      node.argsAt = this.peek().end;
      node.args = this.args();
    }
    if (this.is("{")) {
      const open = this.peek().start;
      node.body = this.view();
      node.bodySpan = this.from(open);
    }
    node.span = this.from(name.start);
    return node;
  }

  private style(): ViewNode {
    const start = this.expect("style").start;
    let variant: StyleVariant = { kind: "base" };
    if (this.accept("hover")) variant = { kind: "hover" };
    else if (this.accept("below")) variant = { kind: "below", breakpoint: this.ident("a breakpoint name").text };
    else if (this.accept("when")) variant = { kind: "when", test: this.expr() };
    this.expect("{");
    const props = this.until("}", () => this.property());
    return { kind: "style", variant, props, span: this.from(start) };
  }

  // ---- expressions ----

  private args(): Arg[] {
    this.expect("(");
    return this.until(")", () => {
      const t = this.peek();
      if (t.kind === "ident" && !RESERVED.has(t.text) && this.is(":", 1)) return this.property();
      return { value: this.expr(), span: this.from(t.start) };
    });
  }

  expr(minimum = 0): Expr {
    return this.nested(() => {
      const start = this.peek().start;
      let left = this.unary();
      for (;;) {
        const t = this.peek();
        const level = t.kind === "punct" ? PRECEDENCE[t.text] : undefined;
        if (level === undefined || level <= minimum) return left;
        this.next();
        const right = this.expr(level);
        left = { kind: "binary", op: t.text, left, right, span: this.from(start) };
        if ((level === 3 || level === 4) && PRECEDENCE[this.peek().text] === level && this.peek().kind === "punct") {
          throw new SyntaxFailure("AXM1013", "comparisons cannot be chained", this.peek(), "parentheses or '&&'", `'${this.peek().text}'`);
        }
      }
    });
  }

  private unary(): Expr {
    const t = this.peek();
    if (this.is("!") || this.is("-")) {
      this.next();
      const operand = this.nested(() => this.unary());
      return { kind: "unary", op: t.text as "!" | "-", operand, span: this.from(t.start) };
    }
    let e = this.primary();
    for (;;) {
      if (this.accept(".")) {
        const name = this.next();
        if (name.kind !== "ident") this.fail("a member name", name);
        e = { kind: "member", object: e, name: name.text, span: this.from(t.start) };
      } else if (this.is("(")) e = { kind: "call", callee: e, args: this.args(), span: this.from(t.start) };
      else if (this.accept("with")) e = { kind: "with", object: e, args: this.args(), span: this.from(t.start) };
      else return e;
    }
  }

  private primary(): Expr {
    const t = this.next();
    const span = { start: t.start, end: t.end };
    switch (t.kind) {
      case "number":
        return { kind: "number", value: t.value!, span };
      case "dimension":
        return { kind: "dimension", value: t.value!, unit: t.unit!, span };
      case "color":
        return { kind: "color", value: t.text.toUpperCase(), span };
      case "string":
        return {
          kind: "text",
          parts: t.parts!.map((p) => {
            if (p.range === undefined) return p.text!;
            const inner = new Parser(this.text, lex(this.text, p.range.start, p.range.end));
            inner.depth = this.depth;
            const e = inner.expr();
            inner.expectEnd();
            return e;
          }),
          span,
        };
      case "ident":
        break;
      default: {
        if (t.text === "(") {
          const e = this.expr();
          this.expect(")");
          return e;
        }
        if (t.text === "[") return { kind: "list", items: this.until("]", () => this.expr()), span: this.from(t.start) };
        return this.fail("an expression", t);
      }
    }
    switch (t.text) {
      case "true":
      case "false":
        return { kind: "boolean", value: t.text === "true", span };
      case "none":
        return { kind: "none", span };
      case "if": {
        const test = this.expr();
        this.expect("then");
        const then = this.expr();
        this.expect("else");
        return { kind: "if", test, then, else: this.expr(), span: this.from(t.start) };
      }
      case "match": {
        const subject = this.expr();
        return { kind: "match", subject, arms: this.arms(() => this.expr()), span: this.from(t.start) };
      }
    }
    if (RESERVED.has(t.text)) this.fail("an expression", t);
    if (this.accept("=>")) return { kind: "lambda", param: t.text, body: this.expr(), span: this.from(t.start) };
    return { kind: "name", name: t.text, span };
  }
}
