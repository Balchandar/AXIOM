import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { type Input, Session, directoryInput, sha256 } from "../compiler/src/index.ts";
import { HEADER, compileOk, memoryInput, textFiles } from "./helpers.ts";

const root = join(import.meta.dirname, "..");
const example = join(root, "examples/enterprise-console");
const cli = join(root, "tooling/cli/axm.ts");
const scratch = mkdtempSync(join(tmpdir(), "axiom-test-"));
after(() => rmSync(scratch, { recursive: true }));

const consoleInput = directoryInput(join(example, "app.axm"));
/** The example with one textual replacement. */
function patched(module: string, from: string, to: string): Input {
  const original = consoleInput.readSource(module)!;
  assert.ok(original.includes(from), `${module} contains ${from}`);
  return { ...consoleInput, readSource: (p) => (p === module ? original.replace(from, to) : consoleInput.readSource(p)) };
}
const changedFiles = (a: Record<string, string>, b: Record<string, string>) => Object.keys({ ...a, ...b }).filter((k) => a[k] !== b[k]).sort();

test("repeated compilation is byte-identical", () => {
  const first = textFiles(compileOk(consoleInput));
  for (let i = 0; i < 20; i++) assert.deepEqual(textFiles(compileOk(consoleInput)), first);
});

test("separate processes in different directories, locales and time zones agree", () => {
  const copy = join(scratch, "elsewhere");
  cpSync(example, copy, { recursive: true });
  const build = (dir: string, out: string, env: Record<string, string>) => {
    execFileSync(process.execPath, [cli, "build", join(dir, "app.axm"), "--out", join(scratch, out)], { env: { PATH: process.env["PATH"], ...env }, stdio: "pipe" });
    return readFileSync(join(scratch, out, "manifest.json"), "utf8");
  };
  assert.equal(
    build(example, "one", { TZ: "UTC", LANG: "C" }),
    build(copy, "two", { TZ: "Asia/Kolkata", LANG: "tr_TR.UTF-8", LC_ALL: "tr_TR.UTF-8" }),
  );
});

test("formatting and comments change neither the build identity nor the program", () => {
  const before = compileOk(consoleInput);
  const after = compileOk(patched("shell.axm", "component Shell(", "\n// a comment\n   component   Shell  ("));
  assert.equal(after.manifest!.buildId, before.manifest!.buildId);
  assert.deepEqual(changedFiles(textFiles(before), textFiles(after)), ["manifest.json"]); // it records source hashes
});

test("moving a declaration to another module does not change the build identity", () => {
  const decl = 'component A() { text(value: "a") }\n';
  const one = compileOk(memoryInput({ "app.axm": `${HEADER}page H at "/" { title: "" A() }\n${decl}` }));
  const two = compileOk(memoryInput({ "app.axm": `import { A } from "./a.axm"\n${HEADER}page H at "/" { title: "" A() }\n`, "a.axm": decl }));
  assert.equal(one.manifest!.buildId, two.manifest!.buildId);
});

test("any semantic or asset change gives a new build identity", () => {
  const before = compileOk(consoleInput).manifest!.buildId;
  assert.notEqual(compileOk(patched("shell.axm", "#1D4ED8", "#1E40AF")).manifest!.buildId, before);
  assert.notEqual(compileOk({ ...consoleInput, readAsset: () => Buffer.from("<svg/>") }).manifest!.buildId, before);
});

test("the manifest describes every other file", () => {
  const c = compileOk(consoleInput);
  assert.deepEqual(c.manifest!.files.map((f) => f.path).sort(), [...c.files.keys()].filter((f) => f !== "manifest.json").sort());
  for (const f of c.manifest!.files) assert.equal(f.sha256, sha256(c.files.get(f.path)!));
});

// ---- incremental compilation: what is reused, and that reuse is never observable ----

/** Compiles `before` then `after` in one session and checks the result against a cold build. */
function incremental(before: Input, after: Input) {
  const session = new Session();
  const cold = textFiles(compileOk(before, session));
  const warm = compileOk(after, session);
  assert.deepEqual(textFiles(warm), textFiles(compileOk(after)), "warm and cold builds agree");
  return { stats: warm.stats, changed: changedFiles(cold, textFiles(warm)).filter((f) => f !== "manifest.json") };
}

test("no change does no work", () => {
  const { stats, changed } = incremental(consoleInput, consoleInput);
  assert.deepEqual([stats.parsed, stats.checked, stats.generated, changed], [[], [], [], []]);
});

test("a design token affects only its own unit, its contrast checks and the stylesheet", () => {
  const { stats, changed } = incremental(consoleInput, patched("shell.axm", "color line = #CBD5E1", "color line = #94A3B8"));
  assert.deepEqual(stats.parsed, ["shell.axm"]);
  assert.deepEqual(stats.checked, ["design"]);
  assert.deepEqual(changed, ["app.css"]);

  // `primary` is a background, so the units that set it re-verify their contrast.
  const contrast = incremental(consoleInput, patched("shell.axm", "#1D4ED8", "#1E40AF"));
  assert.deepEqual(contrast.stats.checked.sort(), ["component.InviteForm", "design"]);
  assert.deepEqual(contrast.changed, ["app.css"]);
});

test("a label affects one component", () => {
  const { stats, changed } = incremental(consoleInput, patched("directory.axm", '"Search by name"', '"Find by name"'));
  assert.deepEqual([stats.checked, stats.generated], [["component.Filters"], ["component.Filters"]]);
  assert.deepEqual(changed, ["app.js"]);
});

test("a function body is invisible to its callers; its signature is not", () => {
  const body = incremental(consoleInput, patched("directory.axm", '"Administrator"', '"Admin"'));
  assert.deepEqual(body.stats.checked, ["function.roleName"]);
  const signature = incremental(consoleInput, patched("directory.axm", "function filterName(filter:", "function filterName(  filter:"));
  assert.deepEqual(signature.stats.checked, []);
});

test("a type change re-checks the units that consult the type", () => {
  const before = consoleInput;
  const session = new Session();
  compileOk(before, session);
  const warm = session.compile(patched("directory.axm", "enum Role { Admin, Member, Viewer }", "enum Role { Admin, Member, Viewer, Guest }"));
  assert.equal(warm.ok, false);
  assert.deepEqual(warm.diagnostics.map((d) => d.code), ["AXM3034"]); // roleName is no longer exhaustive
  assert.ok(!warm.stats.checked.includes("component.Shell"));
  assert.ok(warm.stats.checked.includes("component.InviteForm"));
});

test("random edit sequences: a warm session always equals a cold build", () => {
  let seed = 7;
  const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  const edits: [string, string, string][] = [
    ["shell.axm", "#CBD5E1", "#94A3B8"], ["shell.axm", "4px", "5px"], ["shell.axm", "720px", "640px"], ["shell.axm", 'color.ink, font', "color.muted, font"],
    ["directory.axm", '"Name"', '"Full name"'], ["directory.axm", "manager: Optional<Text>", "manager: Optional<Number>"], ["directory.axm", "Number = Directory", "Text = Directory"],
    ["invite.axm", '"Enter a name."', '"Name?"'], ["app.axm", "Metric(label: Text", "Metric(caption: Text"], ["app.axm", '"/users/{id}"', '"/people/{id}"'], ["app.axm", '"/invite"', '"/invite/{who}"'],
  ];
  const active = new Set<number>();
  const session = new Session();
  for (let step = 0; step < 120; step++) {
    const i = random(edits.length);
    if (!active.delete(i)) active.add(i);
    const input: Input = {
      ...consoleInput,
      readSource: (p) => [...active].sort().reduce((text, e) => (edits[e]![0] === p ? text?.replace(edits[e]![1], edits[e]![2]) : text), consoleInput.readSource(p)),
    };
    const warm = session.compile(input);
    const cold = new Session().compile(input);
    assert.deepEqual([warm.diagnostics, textFiles(warm)], [cold.diagnostics, textFiles(cold)], `after ${step} edits`);
  }
});

// ---- command line ----

const axm = (...args: string[]) => spawnSync(process.execPath, [cli, ...args], { encoding: "utf8" });

test("verify accepts a faithful build and rejects a modified one", () => {
  const out = join(scratch, "verified");
  const app = join(example, "app.axm");
  assert.equal(axm("build", app, "--out", out).status, 0);
  assert.equal(axm("verify", app, "--out", out).status, 0);
  writeFileSync(join(out, "app.js"), "// tampered");
  writeFileSync(join(out, "extra.js"), "");
  const r = axm("verify", app, "--out", out);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /differs: app\.js\nunexpected: extra\.js/);
});

test("an unchanged rebuild writes nothing, and foreign directories are refused", () => {
  const out = join(scratch, "again");
  const app = join(example, "app.axm");
  axm("build", app, "--out", out);
  assert.match(axm("build", app, "--out", out).stdout, /^\w{64}\n0 of /);
  const refused = axm("build", app, "--out", example);
  assert.equal(refused.status, 2);
  assert.match(refused.stderr, /was not produced by axm/);
});

test("exit codes and streams: 1 for an invalid program, 2 for misuse", () => {
  const bad = join(scratch, "bad.axm");
  writeFileSync(bad, "page");
  const r = axm("check", bad);
  assert.deepEqual([r.status, r.stdout], [1, ""]);
  assert.match(r.stderr, /bad\.axm:1:5: error AXM1010/);
  assert.equal(JSON.parse(axm("check", bad, "--json").stdout).ok, false);
  assert.equal(axm("frobnicate", bad).status, 2);
  assert.equal(axm("build").status, 2);
});
