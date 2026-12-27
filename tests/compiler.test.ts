import assert from "node:assert/strict";
import { test } from "node:test";
import { expression } from "../compiler/src/codegen/javascript.ts";
import { Session, formatDiagnostic } from "../compiler/src/index.ts";
import { parseFragment, parseModule } from "../compiler/src/parser.ts";
import { printExpr } from "../compiler/src/printer.ts";
import { equal, ops, tag, urlPart } from "../runtime/runtime.js";
import { HEADER, compileOk, memoryInput, textFiles } from "./helpers.ts";

const page = (body = "", title = '""') => `page Home at "/" { title: ${title} ${body} }\n`;

/** Compiles `function f(): T = …` and runs the generated JavaScript against the real runtime operations. */
function evaluate(type: string, body: string, declarations = ""): unknown {
  const show = type === "Number" || type === "Text" ? '"{f()}"' : 'if f() == f() then "" else ""';
  const c = compileOk(memoryInput({ "app.axm": `${HEADER}${declarations}\nfunction f(): ${type} = ${body}\n${page("", show)}` }));
  const js = (c.files.get("app.js") as string).split("\n").filter((l) => l.startsWith("const f_")).join("\n");
  return new Function("$", "ops", `"use strict"; ${js}; return f_f();`)({ equal, tag, urlPart }, ops);
}

test("expression semantics", () => {
  const cases: [string, string, unknown][] = [
    ["Number", "1 + 2 * 3 - 4 / 2", 5],
    ["Number", "10 - 3 - 2", 5],
    ["Number", "-(2 - 5)", 3],
    ["Number", "(-7).mod(3)", 2],
    ["Text", '"{1}{2}"', "12"],
    ["Text", '"a{1 + 1}b"', "a2b"],
    ["Text", "3.14159.fixed(2)".replace("3.14159", "(3.14159)"), "3.14"],
    ["Number", '"héllo 👋".length', 7],
    ["Boolean", "!(1 < 2) || 3 >= 3 && true", true],
    ["Number", "if 1 == 1 then 2 else 3", 2],
    ["List<Number>", "[3, 1, 2].sortBy(x => x)", [1, 2, 3]],
    ["List<Number>", "[1, 2, 3, 4].where(x => x > 1).map(x => x * 10).take(2)", [20, 30]],
    ["Number", "[1, 2, 3].sum(x => x)", 6],
    ["Number", "[].length", 0],
    ["Optional<Number>", "[].first", null],
    ["Optional<Number>", '"12.5".toNumber()', 12.5],
    ["Optional<Number>", '"0x1f".toNumber()', null],
    ["Number", '"x".toNumber().or(7)', 7],
    ["Boolean", "[1, 2] == [1, 2]", true],
    ["Boolean", "some(1) == none", false],
    ["List<Number>", "[1, 2].append(3).concat([4]).reverse()", [4, 3, 2, 1]],
    ["Boolean", "[1, 2, 3].any(x => x == 2) && ![1, 2].all(x => x == 2)", true],
    ["Number", "match some(4) { some(n) => n + 1, none => 0 }", 5],
  ];
  for (const [type, body, expected] of cases) assert.deepEqual(evaluate(type, body), expected, body);
});

test("records, enums and nested matches", () => {
  const types = "enum Shape { Dot, Box(w: Number, h: Number) }\nrecord P { x: Number, s: Shape }\n";
  assert.equal(evaluate("Number", "match P(x: 1, s: Shape.Box(2, h: 3)).s { Dot => 0, Box(w, h) => match some(w) { some(q) => q * h, none => 0 } }", types), 6);
  assert.deepEqual(evaluate("P", "P(x: 1, s: Shape.Dot) with (x: 2)", types), { x: 2, s: "Dot" });
  assert.equal(evaluate("Boolean", "Shape.Box(1, 2) == Shape.Box(w: 1, h: 2) && Shape.Box(1, 2) != Shape.Dot", types), true);
});

test("a function parameter named like a JavaScript keyword or global is safe", () => {
  const source = `${HEADER}function g(class: Number, window: Number, S: Number): Number = class + window + S\n${page("", '"{g(1, 2, 3)}"')}`;
  assert.match(compileOk(memoryInput({ "app.axm": source })).files.get("app.js") as string, /_class \+ _window/);
});

test("the canonical printer preserves meaning", () => {
  for (const source of ["(1 + 2) * 3", "a - (b - c)", '"x{f("y{1}")}\\{"', "x => x.y with (z: some(1))", "match a { some(b) => -b, none => (if c then 1 else 2) }", "!(a && b)"]) {
    const tree = parseFragment(source, (p) => p.expr());
    const printed = printExpr(tree);
    assert.equal(printExpr(parseFragment(printed, (p) => p.expr())), printed, source);
  }
  assert.notEqual(printExpr(parseFragment("(1 + 2) * 3", (p) => p.expr())), printExpr(parseFragment("1 + 2 * 3", (p) => p.expr())));
});

test("syntax errors in several declarations are all reported", () => {
  const { diagnostics } = parseModule("a.axm", "record A { x }\nrecord B { y: Text }\nstate C { z }\n");
  assert.deepEqual(diagnostics.map((d) => d.start.line), [1, 3]);
});

test("diagnostics carry every field a tool needs", () => {
  const { diagnostics } = new Session().compile(memoryInput({ "app.axm": `${HEADER}state S { count: Number = "1" }\n${page()}` }));
  const { file, code, severity, start, end, expected, actual } = diagnostics[0]!;
  assert.deepEqual({ file, code, severity, start, end, expected, actual }, {
    file: "app.axm", code: "AXM3000", severity: "error", expected: "Number", actual: "Text",
    start: { line: 2, column: 27, offset: HEADER.length + 26 }, end: { line: 2, column: 30, offset: HEADER.length + 29 },
  });
  const typo = new Session().compile(memoryInput({ "app.axm": `${HEADER}${page("colunm {}")}` }));
  assert.match(formatDiagnostic(typo.diagnostics[0]!), /did you mean 'column'\?/);
});

test("modules: names must be imported, and must exist where they are imported from", () => {
  const lib = 'function helper(): Text = "h"\n';
  const run = (head: string) => new Session().compile(memoryInput({ "app.axm": `${head}${HEADER}${page("", '"{helper()}"')}`, "lib.axm": lib }));
  assert.equal(run('import { helper } from "./lib.axm"\n').ok, true);
  assert.equal(run('import { other } from "./lib.axm"\n').diagnostics[0]?.code, "AXM2022");
  const wrong = new Session().compile(memoryInput({ "app.axm": `import { x } from "./lib.axm"\n${HEADER}${page("", '"{helper()}"')}`, "lib.axm": `${lib}function x(): Text = ""\n` }));
  assert.equal(wrong.diagnostics[0]?.code, "AXM2002");
});

test("import cycles are allowed", () => {
  compileOk(memoryInput({
    "app.axm": `import { Nav } from "./nav.axm"\n${HEADER}${page("Nav()")}`,
    "nav.axm": 'import { Home } from "./app.axm"\ncomponent Nav() { link(label: "Home", to: Home()) }\n',
  }));
});

test("generated policy grants exactly the declared network origins", () => {
  const build = (network: string) => textFiles(compileOk(memoryInput({ "app.axm": HEADER.replace('network: ["self"]', network) + page() })))["index.html"]!;
  assert.match(build('network: ["self", "https://api.example.com"]'), /connect-src https:\/\/api\.example\.com 'self'/);
  assert.match(build(""), /connect-src 'none'/);
  assert.doesNotMatch(build(""), /unsafe-/);
});

test("text in source cannot escape into markup or code", () => {
  const hostile = '</title><script>alert(1)</script>\\"\u2028`$\\{x\\}';
  const files = textFiles(compileOk(memoryInput({ "app.axm": `${HEADER.replace('title: "T"', `title: "${hostile}"`)}${page(`text(value: "${hostile}")`)}` })));
  assert.doesNotMatch(files["index.html"]!, /<script>alert/);
  assert.ok(files["app.js"]!.includes(JSON.stringify('</title><script>alert(1)</script>"\u2028`${x}')));
});

test("unreachable declarations are reported and omitted", () => {
  const c = compileOk(memoryInput({ "app.axm": `${HEADER}component Dead() { text(value: "zombie") }\n${page()}` }));
  assert.equal(c.diagnostics[0]?.code, "AXM6001");
  assert.doesNotMatch(c.files.get("app.js") as string, /zombie/);
});

test("the semantic graph records typed nodes and dependency edges", () => {
  const c = compileOk(memoryInput({ "app.axm": `${HEADER}design { color ink = #111111 }
state S { n: Number = 0  derive twice: Number = S.n * 2 }
transition Add(by: Number) { set S.n = S.n + by }
${page('text @out(value: "{S.twice}") { style { color: color.ink } } button(label: "+") { on click -> Add(1) }')}` }));
  const { nodes, edges } = c.graph!;
  assert.deepEqual(nodes.find((n) => n.address === "state.S.n"), { address: "state.S.n", kind: "cell", parent: "state.S", type: "Number", props: { value: "0" } });
  assert.equal(nodes.find((n) => n.address === "page.Home@out")?.props["style.color"], "color.ink");
  const has = (from: string, kind: string, to: string) => assert.ok(edges.some((e) => e.from === from && e.kind === kind && e.to === to), `${from} ${kind} ${to}`);
  has("state.S.twice", "reads", "state.S.n");
  has("transition.Add", "writes", "state.S.n");
  has("page.Home@out", "reads", "state.S.twice");
  has("page.Home@out", "uses-token", "design.color.ink");
  has("page.Home/button[0]", "dispatches", "transition.Add");
});

test("IR contains no source positions", () => {
  const c = compileOk(memoryInput({ "app.axm": `${HEADER}${page('text(value: "a")')}` }));
  assert.doesNotMatch(JSON.stringify(c.units), /"(span|start|end)"/);
  assert.equal(expression({ op: "literal", value: "x" }), '"x"');
});
