// Draws docs/assets/unread-change.png: the same four mistakes hidden in the same large pull request, in ordinary
// code (the React version) and in AXIOM. The picture names no language, because the point is not a comparison of them. Counts come from `git diff` and results from running `tsc --strict` and `axm check`.
// Needs network access once, to install React's type declarations into a temporary directory.
// Usage: node tooling/docs/render-unread-change.ts [output.png]
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { sha256 } from "../../compiler/src/index.ts";
import { type Files, addAxiomMistakes, addReactMistakes, largeChange, largeReactChange } from "./large-change.ts";

const FEATURES = 200;
/** The reader's words for each mistake. Drawing fails if the compiler reports anything else. */
const MISTAKES: Record<string, string> = {
  AXM3007: "Sends the data to an unapproved site",
  AXM3034: "Shows nothing when loading fails",
  AXM3020: "Has a search box without a label",
  AXM3040: "Calls itself forever",
};

const path = (relative: string) => fileURLToPath(new URL(`../../${relative}`, import.meta.url));
const directory = mkdtempSync(join(tmpdir(), "axiom-unread-"));
process.on("exit", () => rmSync(directory, { recursive: true, force: true }));

function repository(name: string, versions: { before: Files; after: Files }) {
  const cwd = join(directory, name);
  mkdirSync(cwd);
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=example", "-c", "user.email=example@example.com", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8", stdio: "pipe", maxBuffer: 1 << 28 });
  git("init", "-q", "-b", "main");
  for (const [version, files] of Object.entries(versions)) {
    if (version === "after") git("checkout", "-q", "-b", "feature");
    for (const [file, text] of Object.entries(files)) writeFileSync(join(cwd, file), text);
    git("add", "-A");
    git("commit", "-q", "-m", version);
  }
  const files = git("diff", "--no-renames", "--numstat", "main", "feature").trim().split("\n").map((line) => {
    const [added, removed, file] = line.split("\t") as [string, string, string];
    return { file, added: Number(added), removed: Number(removed) };
  });
  const sum = (key: "added" | "removed") => files.reduce((n, f) => n + f[key], 0);
  return { cwd, git, files, added: sum("added"), removed: sum("removed") };
}

const reactVersions = largeReactChange(FEATURES), axiomVersions = largeChange(FEATURES);
addReactMistakes(reactVersions.after);
addAxiomMistakes(axiomVersions.after);
const react = repository("react", reactVersions), axiom = repository("axiom", axiomVersions);

execFileSync("npm", ["install", "--silent", "--no-save", "--prefix", directory, "react@19.3.1", "@types/react@19.3.4"], { stdio: "pipe" });
const tsc = spawnSync(process.execPath, [path("node_modules/typescript/bin/tsc"), "--noEmit", "--strict", "--noUnusedLocals", "--jsx", "react-jsx", "--module", "esnext", "--moduleResolution", "bundler", "--target", "es2022", "--lib", "es2023,dom,dom.iterable", "--types", "react", "app.tsx"], { cwd: react.cwd, encoding: "utf8" });
if (tsc.status !== 0) throw new Error(`the React version does not type-check:\n${tsc.stdout}`);

const check = spawnSync(process.execPath, [path("tooling/cli/axm.ts"), "check", "app.axm", "--json"], { cwd: axiom.cwd, encoding: "utf8" });
const { diagnostics } = JSON.parse(check.stdout) as { diagnostics: { code: string; severity: string; file: string; line?: number; message: string }[] };
const text = spawnSync(process.execPath, [path("tooling/cli/axm.ts"), "check", "app.axm"], { cwd: axiom.cwd, encoding: "utf8" }).stderr;
const found = Object.keys(MISTAKES).map((code) => diagnostics.find((d) => d.code === code));
if (check.status !== 1 || diagnostics.length !== found.length || found.includes(undefined)) throw new Error(`unexpected result:\n${text}`);

const escape = (s: string) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;");
const number = (n: number) => n.toLocaleString("en-US");
/** One changed file as a small page. Each mark stands for a sixth of its changed lines, in Git's order. */
const patch = react.git("diff", "--no-renames", "-U0", "main", "feature").split(/^diff --git .*\n/m).slice(1).map((part) => ({
  file: /^\+\+\+ b\/(.+)$/m.exec(part)![1]!,
  lines: part.slice(part.indexOf("\n@@") + 1).split("\n").filter((l) => /^[-+]/.test(l)),
}));
if (patch.length !== react.files.length) throw new Error("some changed files are not drawn");
const MARKS = 6;
const tiles = patch.toSorted((a, b) => (sha256(a.file) < sha256(b.file) ? -1 : 1)).map(({ lines }) => `<div>${Array.from({ length: MARKS }, (_, i) => {
  const line = lines[Math.floor((i * lines.length) / MARKS)]!;
  return `<b class="${line[0] === "+" ? "add" : "del"}" style="width:${28 + Math.min(line.trim().length, 72)}%"></b>`;
}).join("")}</div>`).join("");
const mistake = (d: { code: string; file: string; message: string }) => {
  // "file:line:column: error CODE: message", as printed by the compiler.
  const line = new RegExp(`^${d.file.replace(".", "\\.")}:(\\d+):\\d+: error ${d.code}`, "m").exec(text)![1];
  return `<li><strong>${MISTAKES[d.code]}</strong><code><b>${d.file}:${line}</b> ${escape(d.message)}</code></li>`;
};

const html = `<!doctype html><meta charset="utf-8"><style>
* { box-sizing: border-box; margin: 0; padding: 0; }
body { position: relative; width: 1920px; height: 1080px; padding: 42px 60px 0; color: #e8edf2; font: 26px/1.35 Inter, sans-serif; background-color: #15191e;
  background-image: linear-gradient(#1c2228 1px, transparent 1px), linear-gradient(90deg, #1c2228 1px, transparent 1px); background-size: 40px 40px; }
h1 { font-size: 59px; font-weight: 650; letter-spacing: -1.6px; line-height: 1.1; }
.lead { margin-top: 10px; font-size: 30px; color: #a9b4c0; }
code { font-family: "JetBrains Mono", monospace; font-variant-ligatures: none; }
.panels { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 36px; margin-top: 26px; }
.panel { height: 724px; padding: 22px 28px; background: #1b2027; border: 2px solid #2c343d; border-radius: 14px; } .panel.axiom { border-color: #3f8fe0; }
.kind { font-size: 25px; color: #a9b4c0; }
h2 { font-size: 42px; font-weight: 650; letter-spacing: -.8px; white-space: nowrap; } h2 b { font-size: 36px; margin-left: 10px; } .axiom h2 { color: #6fb4ff; }
.plus { color: #58c596; } .minus { color: #ec7a83; }
.tiles { display: grid; grid-template-columns: repeat(27, 1fr); gap: 5px; margin-top: 14px; }
.tiles div { height: 25.8px; padding: 2.4px; background: #252c34; border-radius: 2px; overflow: hidden; }
.tiles b { display: block; height: 2.1px; margin-bottom: 1.4px; } .add { background: #58b889; } .del { background: #e06c75; }
.ask { height: 60px; display: flex; align-items: center; font-size: 27px; font-weight: 550; white-space: nowrap; }
.result { display: flex; align-items: center; height: 58px; margin-top: 16px; padding: 0 18px; border-radius: 8px; font-size: 27px; font-weight: 600; white-space: nowrap; }
.react .result { margin-top: 0; } .panel .result.pass { background: #1b3a2d; color: #8fe0b8; } .panel .result.stop { background: #45242a; color: #ffb3b9; }
ul { list-style: none; margin-top: 14px; height: 500px; display: grid; grid-template-rows: repeat(4, 1fr); gap: 12px; }
li { padding: 0 18px; background: #20262e; border-left: 5px solid #ec7a83; border-radius: 6px; display: flex; flex-direction: column; justify-content: center; gap: 6px; }
li strong { font-size: 30px; font-weight: 600; } li code { font-size: 17.4px; color: #a9b4c0; white-space: nowrap; } li code b { color: #6fb4ff; font-weight: 500; }
.split { display: grid; grid-template-columns: 1fr 1fr; gap: 36px; margin-top: 20px; font-size: 25px; } .split p { white-space: nowrap; color: #c3cdd7; } .split strong { color: #fff; }
footer { position: absolute; left: 60px; bottom: 22px; font-size: 20px; color: #8d99a6; white-space: nowrap; }
</style>
<h1>You won’t read every line AI writes. What gets caught anyway?</h1>
<p class="lead">The same four mistakes, hidden in the same large pull request.</p>
<section class="panels">
  <div class="panel react"><p class="kind">Ordinary code</p><h2>${react.files.length} files changed <b class="plus">+${number(react.added)}</b><b class="minus">−${number(react.removed)}</b></h2>
    <div class="tiles">${tiles}</div><p class="ask">Four of these files hide a mistake. Which four?</p>
    <p class="result pass">Type check: passed, 0 errors</p></div>
  <div class="panel axiom"><p class="kind">AXIOM definitions</p><h2>${found.length} mistakes found</h2>
    <ul>${found.map((d) => mistake(d!)).join("")}</ul>
    <p class="result stop">Compiler check: failed, no app is built</p></div>
</section>
<section class="split"><p><strong>AXIOM checks</strong> where data goes, failures, labels and endless code.</p><p><strong>You still check</strong> that it is the right feature, done the right way.</p></section>
<footer>Generated ${FEATURES}-feature test apps; a script added the mistakes. For ordinary code, linters, tests and security policies can catch some of these if a team sets them up.</footer>`;

const output = process.argv[2] ?? path("docs/assets/unread-change.png");
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 2 });
await page.setContent(html);
await page.evaluate("document.fonts.ready.then(() => {})");
const overflow = await page.evaluate("[...document.querySelectorAll('h1, h2, .panel, .ask, .result, li, .split p')].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent.slice(0, 70)).join('; ')");
if (overflow !== "") throw new Error(`text does not fit: ${overflow}`);
await page.screenshot({ path: output });
await browser.close();
process.stdout.write(`${output}\nreact: ${react.files.length} files, +${react.added} -${react.removed}, tsc passed\naxiom: ${axiom.files.length} files, +${axiom.added} -${axiom.removed}, ${found.length} errors\n`);
