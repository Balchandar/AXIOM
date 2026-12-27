import type { Arg, Arm, Expr, Param, Pattern, Statement } from "./ast.ts";
import { showTypeRef } from "./symbols.ts";

/** Canonical text of expressions and statements: the form used in graphs and `expect` comparisons. */
export function printExpr(e: Expr): string {
  switch (e.kind) {
    case "number":
    case "boolean": return String(e.value);
    case "none": return "none";
    case "text": return `"${e.parts.map((p) => (typeof p === "string" ? escapeText(p) : `{${printExpr(p)}}`)).join("")}"`;
    case "dimension": return `${e.value}${e.unit}`;
    case "color": return e.value;
    case "name": return e.name;
    case "member": return `${operand(e.object)}.${e.name}`;
    case "call": return `${operand(e.callee)}(${printArgs(e.args)})`;
    case "list": return `[${e.items.map(printExpr).join(", ")}]`;
    case "unary": return `${e.op}${operand(e.operand)}`;
    case "binary": return `${operand(e.left)} ${e.op} ${operand(e.right)}`;
    case "if": return `if ${printExpr(e.test)} then ${printExpr(e.then)} else ${printExpr(e.else)}`;
    case "match": return `match ${printExpr(e.subject)} { ${printArms(e.arms, printExpr)} }`;
    case "lambda": return `${e.param} => ${printExpr(e.body)}`;
    case "with": return `${operand(e.object)} with (${printArgs(e.args)})`;
  }
}

const COMPOUND = new Set<Expr["kind"]>(["binary", "if", "match", "lambda", "with", "unary"]);
const operand = (e: Expr): string => (COMPOUND.has(e.kind) ? `(${printExpr(e)})` : printExpr(e));

export const printArgs = (args: Arg[]): string => args.map((a) => (a.name === undefined ? "" : `${a.name}: `) + printExpr(a.value)).join(", ");
export const printParams = (params: Param[]): string => params.map((p) => `${p.name}: ${showTypeRef(p.type)}`).join(", ");
const printPattern = (p: Pattern): string => (p.binds.length > 0 ? `${p.tag}(${p.binds.join(", ")})` : p.tag);
const printArms = <B>(arms: Arm<B>[], body: (b: B) => string): string => arms.map((a) => `${printPattern(a.pattern)} => ${body(a.body)}`).join(", ");

function escapeText(s: string): string {
  return s.replace(/[\\"{}]/g, "\\$&").replaceAll("\n", "\\n").replaceAll("\t", "\\t");
}

export function printStatement(s: Statement): string {
  const block = (body: Statement[]): string => `{ ${body.map(printStatement).join(" ")} }`;
  switch (s.kind) {
    case "require": return `require ${printExpr(s.test)}`;
    case "set": return `set ${s.state}.${s.field} = ${printExpr(s.value)}`;
    case "request": return `request ${s.resource}(${printArgs(s.args)})`;
    case "navigate": return `navigate ${printExpr(s.to)}`;
    case "if": return `if ${printExpr(s.test)} ${block(s.then)}${s.else.length > 0 ? ` else ${block(s.else)}` : ""}`;
    case "match": return `match ${printExpr(s.subject)} { ${printArms(s.arms, block)} }`;
  }
}
