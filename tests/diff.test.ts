import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { affectedBy, diffGraphs, directoryInput } from "../compiler/src/index.ts";
import { largeChange, writeRepositories } from "../tooling/docs/large-change.ts";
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

const axm = (cwd: string, ...args: string[]) => spawnSync(process.execPath, [join(root, "tooling/cli/axm.ts"), "diff", ...args], { cwd, encoding: "utf8" });

test("axm diff prints the diff, and fails if a version does not compile", () => {
  const path = (name: string) => join(root, "examples/semantic-diff", name, "app.axm");
  const same = axm(root, path("before"), path("before"), "--json");
  assert.equal(same.status, 0);
  assert.deepEqual(JSON.parse(same.stdout), { added: [], removed: [], changed: [], affected: [] });
  assert.equal(axm(root, path("before")).status, 2);
  assert.equal(axm(root, path("before"), join(root, "examples/missing/app.axm")).status, 1);

  // Real program lines, by declaration, without the code that moved.
  assert.equal(axm(root, path("before"), path("after")).stdout, `4 declarations changed, +13 -1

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

@@ state.Customers (customers.axm)
 ...
   selected: Optional<Number> = none
+  query: Text = ""
   derive sorted: List<Customer> = Customers.all.sortBy(c => c.name)
+  derive results: List<Customer> = Customers.sorted
+    .where(c => c.name.lower().contains(Customers.query.trim().lower()))
 }

@@ transition.Search (search.axm)
+transition Search(text: Text) { set Customers.query = text }

@@ component.CustomerSearch (search.axm)
+component CustomerSearch() {
+  field @query(label: "Search", value: Customers.query, kind: "search") {
+    on input(text) -> Search(text)
+  }
+}
`);
  assert.equal(axm(root, path("after"), path("before")).stdout.split("\n")[0], "4 declarations changed, +1 -13");
});

test("axm diff reads versions from Git", (t) => {
  const directory = mkdtempSync(join(tmpdir(), "axiom-git-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  writeRepositories(directory, 3);
  const repository = join(directory, "axiom");
  const files = axm(repository, "main:app.axm", "app.axm");
  assert.equal(files.stdout.split("\n")[0], "4 declarations changed, +13 -1", files.stderr);
  assert.equal(axm(repository, "main:app.axm", "feature:./app.axm").stdout, files.stdout, "a commit equals its checkout");
  // The Git command that the README sets up.
  const git = (...args: string[]) => spawnSync("git", args, { cwd: repository, encoding: "utf8" });
  git("config", "alias.diff-axiom", `!f() { "${process.execPath}" "${join(root, "tooling/cli/axm.ts")}" diff "$1:app.axm" "$2:app.axm"; }; f`);
  assert.equal(git("diff-axiom", "main", "feature").stdout, files.stdout);
  const unknown = axm(repository, "nowhere:app.axm", "app.axm");
  assert.equal(unknown.status, 2);
  assert.match(unknown.stderr, /'nowhere' is not a commit/);
  // A revision is never read as an option.
  assert.match(axm(repository, "--", "--all:app.axm", "app.axm").stderr, /'--all' is not a commit/);
  assert.equal(axm(repository, "main:missing.axm", "app.axm").status, 1);
});

test("axm diff reads assets and nested programs from Git", (t) => {
  const directory = mkdtempSync(join(tmpdir(), "axiom-git-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  cpSync(join(root, "examples/enterprise-console"), join(directory, "web/console"), { recursive: true });
  const git = (...args: string[]) => assert.equal(spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: directory }).status, 0);
  git("init", "-q");
  git("add", "-A");
  git("commit", "-q", "-m", "x");
  const same = axm(directory, "HEAD:web/console/app.axm", "web/console/app.axm");
  assert.equal(same.stdout, "0 declarations changed, +0 -0\n", same.stderr);
  assert.equal(axm(join(directory, "web"), "HEAD:./console/app.axm", "console/app.axm").stdout, same.stdout);
});
