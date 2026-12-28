import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { affectedBy, diffGraphs, directoryInput } from "../compiler/src/index.ts";
import { largeChange } from "../tooling/docs/large-change.ts";
import { compileOk, memoryInput } from "./helpers.ts";

const root = join(import.meta.dirname, "..");
const version = (name: string) => directoryInput(join(root, "examples/customer-search/axiom", name, "app.axm"));
const before = version("before"), after = version("after");

/** What removing the city from the customer list touches. */
const cityRemoved = ["component.CustomerRow@row/tableCell[2]/text[0]", "component.CustomerRow@row/tableCell[3]", "component.CustomerTable/table[0]/tableRow[0]/tableHeading[3]", "record.Customer.city"];
/** Cells without a name are addressed by position, so the ones around a removed cell count as changed. */
const renumbered = ["component.CustomerRow@toggle", "component.CustomerTable/table[0]/tableRow[0]/tableHeading[2]"];

test("a diff lists what a feature added, changed and removed", () => {
  const a = compileOk(before).graph!, b = compileOk(after).graph!;
  const diff = diffGraphs(a, b);
  assert.deepEqual(diff, {
    added: ["component.CustomerSearch", "component.CustomerSearch@query", "page.Home@search", "state.Customers.query", "state.Customers.results", "transition.Search"],
    removed: cityRemoved,
    changed: [...renumbered, "page.Home@table"],
  });
  // Customer selection is neither changed nor downstream of the change.
  const affected = affectedBy(a, b, diff);
  assert.ok(affected.includes("page.Home") && affected.includes("record.Customer"));
  assert.ok(![...affected, ...diff.changed].some((x) => x.startsWith("transition.ToggleSelection") || x === "state.Customers.selected"), affected.join());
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
    removed: cityRemoved,
    changed: [...renumbered, "page.CustomerPage@table"],
  });
});

const axm = (cwd: string, ...args: string[]) => spawnSync(process.execPath, [join(root, "tooling/cli/axm.ts"), "diff", ...args], { cwd, encoding: "utf8" });

test("axm diff prints the diff, and fails if a version does not compile", () => {
  const path = (name: string) => join(root, "examples/customer-search/axiom", name, "app.axm");
  const same = axm(root, path("before"), path("before"), "--json");
  assert.equal(same.status, 0);
  assert.deepEqual(JSON.parse(same.stdout), { added: [], removed: [], changed: [], affected: [] });
  assert.equal(axm(root, path("before")).status, 2);
  assert.equal(axm(root, path("before"), join(root, "examples/missing/app.axm")).status, 1);

  assert.equal(axm(root, path("before"), path("after")).stdout, `7 declarations changed, +13 -4

@@ record.Customer (app.axm)
 ...
   email: Text
-  city: Text
 }

@@ state.Customers (app.axm)
 ...
   selected: Optional<Number> = none
+  query: Text = ""
   derive sorted: List<Customer> = Customers.all.sortBy(c => c.name)
+  derive results: List<Customer> = Customers.sorted
+    .where(c => c.name.lower().contains(Customers.query.trim().lower()))
 }

@@ transition.Search (app.axm)
+transition Search(text: Text) { set Customers.query = text }

@@ component.CustomerSearch (app.axm)
+component CustomerSearch() {
+  field @query(label: "Search", value: Customers.query, kind: "search") {
+    on input(text) -> Search(text)
+  }
+}

@@ component.CustomerTable (app.axm)
 ...
       tableHeading(text: "Email")
-      tableHeading(text: "City")
       tableHeading(text: "Actions")
 ...

@@ component.CustomerRow (app.axm)
 ...
     tableCell { text(value: customer.email) }
-    tableCell { text(value: customer.city) }
     tableCell {
 ...

@@ page.Home (app.axm)
 ...
       failed(error) => { notice(text: describeError(error), tone: "alert") }
-      ready(_) => { CustomerTable @table(customers: Customers.sorted) }
+      ready(_) => {
+        CustomerSearch @search()
+        CustomerTable @table(customers: Customers.results)
+      }
     }
 ...
`);
  assert.equal(axm(root, path("after"), path("before")).stdout.split("\n")[0], "7 declarations changed, +4 -13");
});

/** An empty repository and a way to commit the files in it. */
function repository(t: TestContext) {
  const directory = mkdtempSync(join(tmpdir(), "axiom-git-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const git = (...args: string[]) => {
    const r = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: directory, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
  };
  git("init", "-q", "-b", "main");
  return { directory, commit: () => (git("add", "-A"), git("commit", "-q", "-m", "x")) };
}

test("axm diff reads versions from Git", (t) => {
  const { directory, commit } = repository(t);
  const { before, after } = largeChange(3);
  const write = (files: Record<string, string>) => Object.entries(files).forEach(([name, text]) => writeFileSync(join(directory, name), text));
  write(before);
  commit();
  write(after);
  const files = axm(directory, "HEAD:app.axm", "app.axm");
  assert.equal(files.stdout.split("\n")[0], "7 declarations changed, +13 -4", files.stderr);
  commit();
  assert.equal(axm(directory, "HEAD~1:app.axm", "main:./app.axm").stdout, files.stdout, "a commit equals its checkout");
  const unknown = axm(directory, "nowhere:app.axm", "app.axm");
  assert.equal(unknown.status, 2);
  assert.match(unknown.stderr, /'nowhere' is not a commit/);
  // A revision is never read as an option.
  assert.match(axm(directory, "--", "--all:app.axm", "app.axm").stderr, /'--all' is not a commit/);
  assert.equal(axm(directory, "main:missing.axm", "app.axm").status, 1);
});

test("axm diff reads assets and nested programs from Git", (t) => {
  const { directory, commit } = repository(t);
  cpSync(join(root, "examples/enterprise-console"), join(directory, "web/console"), { recursive: true });
  commit();
  const same = axm(directory, "HEAD:web/console/app.axm", "web/console/app.axm");
  assert.equal(same.stdout, "0 declarations changed, +0 -0\n", same.stderr);
  assert.equal(axm(join(directory, "web"), "HEAD:./console/app.axm", "console/app.axm").stdout, same.stdout);
});
