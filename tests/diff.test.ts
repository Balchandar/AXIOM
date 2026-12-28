import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { test } from "node:test";
import { affectedBy, diffGraphs, directoryInput } from "../compiler/src/index.ts";
import { largeChange } from "../tooling/docs/large-change.ts";
import { compileOk, memoryInput } from "./helpers.ts";

const root = join(import.meta.dirname, "..");
const version = (name: string) => directoryInput(join(root, "examples/semantic-diff", name, "app.axm"));
const before = version("before"), after = version("after");

test("a diff lists the feature and not the code that moved between files", () => {
  const a = compileOk(before).graph!, b = compileOk(after).graph!;
  const diff = diffGraphs(a, b);
  assert.deepEqual(diff, {
    added: ["component.CustomerSearch", "component.CustomerSearch@query", "page.Home@search", "state.Customers.query", "state.Customers.results", "transition.Search"],
    removed: [],
    changed: ["page.Home@table"],
  });
  // Customer selection is neither changed nor downstream of the change.
  assert.deepEqual(affectedBy(a, b, diff), ["page.Home"]);
});

test("splitting a file into modules is not a change", () => {
  const source = before.readSource("app.axm")!;
  const at = source.indexOf("record Customer"), end = source.indexOf("component CustomerTable");
  const files: Record<string, string> = {
    "app.axm": `import { Customer, Customers, CustomerList, OpenCustomers, ToggleSelection } from "./data.axm"\n${source.slice(0, at)}${source.slice(end)}`,
    "data.axm": source.slice(at, end),
  };
  const split = compileOk({ ...before, readSource: (p) => files[p] });
  assert.deepEqual(diffGraphs(compileOk(before).graph!, split.graph!), { added: [], removed: [], changed: [] });
});

test("the diff stays the size of the feature when every other file is reorganised", () => {
  const { before, after } = largeChange(10);
  const a = compileOk(memoryInput(before)).graph!, b = compileOk(memoryInput(after)).graph!;
  assert.deepEqual(diffGraphs(a, b), {
    added: ["component.CustomerSearch", "component.CustomerSearch@query", "page.CustomerPage@search", "state.Customers.query", "state.Customers.results", "transition.Search"],
    removed: [],
    changed: ["page.CustomerPage@table"],
  });
});

test("axm diff prints the diff, and fails if a version does not compile", () => {
  const run = (...args: string[]) => spawnSync(process.execPath, [join(root, "tooling/cli/axm.ts"), "diff", ...args], { encoding: "utf8" });
  const path = (name: string) => join(root, "examples/semantic-diff", name, "app.axm");
  const same = run(path("before"), path("before"));
  assert.equal(same.status, 0);
  assert.deepEqual(JSON.parse(same.stdout), { added: [], removed: [], changed: [], affected: [] });
  assert.equal(run(path("before")).status, 2);
  assert.equal(run(path("before"), join(root, "examples/missing/app.axm")).status, 1);
});
