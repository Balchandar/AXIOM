import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { type Change, Session, applyEdit, dependents, directoryInput } from "../compiler/src/index.ts";
import { compileOk, textFiles } from "./helpers.ts";

const input = directoryInput(join(import.meta.dirname, "../examples/enterprise-console/app.axm"));
const base = compileOk(input).graph!.hash;
const edit = (...changes: Change[]) => applyEdit(new Session(), input, { base, changes });

test("set changes one property and reports its consequences", () => {
  const r = edit({ op: "set", target: "design.color.line", property: "value", expect: "#CBD5E1", value: "#94A3B8" });
  assert.equal(r.ok, true, JSON.stringify(r.rejection));
  assert.deepEqual(r.diff, { added: [], removed: [], changed: ["design.color.line"] });
  assert.deepEqual(r.affected, ["component.Metric", "component.Metric/column[0]", "page.Dashboard", "page.Dashboard@metrics/Metric[0]", "page.Dashboard@metrics/Metric[1]", "page.Dashboard@metrics/Metric[2]"]);
  assert.deepEqual(r.outputs, ["app.css", "manifest.json"]);
  assert.deepEqual([...r.sources.keys()], ["shell.axm"]);
  assert.equal(r.sources.get("shell.axm"), input.readSource("shell.axm")!.replace("#CBD5E1", "#94A3B8"), "nothing else in the file moves");
});

test("an edited program equals the same program written by hand", () => {
  const r = edit({ op: "set", target: "page.Invite", property: "title", value: '"Invite"' });
  const manual = compileOk({ ...input, readSource: (p) => (p === "app.axm" ? input.readSource(p)!.replace('"Invite a user - Enterprise Console"', '"Invite"') : input.readSource(p)) });
  assert.deepEqual(textFiles(r.compilation!), textFiles(manual));
});

test("a stale base or an unexpected old value is refused", () => {
  assert.equal(applyEdit(new Session(), input, { base: "0", changes: [] }).rejection?.code, "AXM7002");
  const r = edit({ op: "set", target: "design.color.line", property: "value", expect: "#000000", value: "#111111" });
  assert.deepEqual([r.rejection?.code, r.rejection?.expected, r.rejection?.actual], ["AXM7014", "#000000", "#CBD5E1"]);
  // `expect` compares meaning, not spelling.
  assert.equal(edit({ op: "set", target: "design.color.line", property: "value", expect: "#cbd5e1", value: "#111111" }).ok, true);
});

test("set can add a missing argument, a style, and a style block", () => {
  const search = "component.Filters@search";
  const r = edit(
    { op: "set", target: search, property: "disabled", value: "false" },
    { op: "set", target: search, property: "style.width", value: "200px" },
    { op: "set", target: search, property: "style.grow", value: "1" },
  );
  assert.equal(r.ok, true, JSON.stringify([r.rejection, r.diagnostics]));
  const props = r.compilation!.graph!.nodes.find((n) => n.address === search)!.props;
  assert.deepEqual([props["disabled"], props["style.width"], props["style.grow"]], ["false", "200px", "1"]);
});

test("insert, replace, remove and declare", () => {
  const r = edit(
    { op: "declare", module: "app.axm", source: 'component Note(text: Text) { notice(text: text, tone: "status") }' },
    { op: "insert", parent: "page.Invite/Shell[0]", at: "first", source: 'Note(text: "Invitations expire.")' },
    { op: "insert", parent: "component.Filters/row[0]", at: { before: "component.Filters@role" }, source: 'text @hint(value: "or")' },
    { op: "replace", target: "transition.Search", source: "transition Search(text: Text) { set Directory.search = text.trim() }" },
    { op: "remove", target: "page.UserDetail/Shell[0]/link[0]" },
  );
  assert.equal(r.ok, true, JSON.stringify([r.rejection, r.diagnostics]));
  assert.ok(r.diff!.added.includes("component.Filters@hint"));
  assert.deepEqual(r.diff!.removed, ["page.UserDetail/Shell[0]/link[0]"]);
  assert.ok(r.diff!.changed.includes("transition.Search"));
  const order = r.compilation!.graph!.nodes.filter((n) => n.parent === "component.Filters/row[0]").sort((a, b) => a.order! - b.order!);
  assert.deepEqual(order.map((n) => n.address), ["component.Filters@search", "component.Filters@hint", "component.Filters@role"]);
});

test("a page's first child is inserted after its title and enter clauses", () => {
  const r = edit({ op: "insert", parent: "page.Dashboard", at: "first", source: 'text(value: "first")' });
  assert.equal(r.ok, true, JSON.stringify([r.rejection, r.diagnostics]));
});

test("an alias keeps its address when siblings are inserted; a position does not", () => {
  const r = edit({ op: "insert", parent: "component.Filters", at: "first", source: 'row { text(value: "new") }' });
  const nodes = new Set(r.compilation!.graph!.nodes.map((n) => n.address));
  assert.ok(nodes.has("component.Filters@search"));
  assert.ok(nodes.has("component.Filters/row[1]"));
});

test("invalid edits return diagnostics and no sources", () => {
  const cases: [Change, string][] = [
    [{ op: "set", target: "page.Dashboard@nothing", property: "x", value: "1" }, "AXM7010"],
    [{ op: "set", target: "design.color.line", property: "value", value: "#12" }, "AXM7003"],
    [{ op: "set", target: "design.color.line", property: "value", value: "#111111 } evil {" }, "AXM7003"],
    [{ op: "set", target: "state.Directory.search", property: "value", value: "1" }, "AXM7005"],
    [{ op: "set", target: "component.Filters@search", property: "colour", value: "1" }, "AXM7005"],
    [{ op: "set", target: "state.Directory.search", property: "colour", value: "1" }, "AXM7015"],
    [{ op: "remove", target: "component.UserTable" }, "AXM7005"],
    [{ op: "remove", target: "enum.RequestError" }, "AXM7010"],
    [{ op: "replace", target: "transition.Search", source: "transition Other() {}" }, "AXM7013"],
    [{ op: "insert", parent: "component.Filters", at: { before: "component.UserRow@row" }, source: "column {}" }, "AXM7016"],
    [{ op: "insert", parent: "state.Directory", source: "column {}" }, "AXM7017"],
    [{ op: "declare", module: "missing.axm", source: "record X {}" }, "AXM7010"],
    [{ op: "drop" } as unknown as Change, "AXM7012"],
  ];
  for (const [change, code] of cases) {
    const r = edit(change);
    assert.deepEqual([r.ok, r.rejection?.code, r.sources.size], [false, code, 0], JSON.stringify(change));
    if (code === "AXM7005") assert.ok(r.diagnostics.length > 0);
  }
});

test("a sequence may pass through ill-typed states if the end is valid", () => {
  const r = edit(
    { op: "set", target: "page.Dashboard@metrics/Metric[0]", property: "unit", value: '"people"' },
    { op: "replace", target: "component.Metric", source: 'component Metric(label: Text, value: Number, unit: Optional<Text>) { text(value: "{label} {value} {unit.or("")}") }' },
    { op: "set", target: "page.Dashboard@metrics/Metric[0]", property: "unit", value: 'some("people")' },
  );
  assert.equal(r.ok, true, JSON.stringify([r.rejection, r.diagnostics]));
});

test("imports follow edits across modules", () => {
  const r = edit(
    { op: "insert", parent: "component.InviteForm", source: 'Metric(label: "Users", value: Directory.users.length)' },
    { op: "remove", target: "component.Filters" },
    { op: "remove", target: "page.Dashboard/Shell[0]/match[0]/ready/Filters[0]" },
  );
  assert.equal(r.ok, true, JSON.stringify([r.rejection, r.diagnostics]));
  assert.match(r.sources.get("invite.axm")!, /^import \{ Dashboard, Metric \} from "\.\/app\.axm"$/m);
  assert.doesNotMatch(r.sources.get("app.axm")!, /Filters/);
});

test("impact follows dependencies through derived state, components and pages", () => {
  const found = dependents(compileOk(input).graph!, "state.Directory.search");
  for (const a of ["state.Directory.visible", "transition.Search", "component.Filters@search", "page.Dashboard"]) assert.ok(found.includes(a), a);
  assert.ok(!found.some((a) => a.startsWith("page.Invite")), found.join("\n"));
});
