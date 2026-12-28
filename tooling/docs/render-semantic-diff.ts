// Draws docs/assets/semantic-diff.png from the real output of `git diff` and `axm diff` on the change
// built by large-change.ts. Usage: node tooling/docs/render-semantic-diff.ts [output.png]
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { diffGraphs, directoryInput, Session, sha256 } from "../../compiler/src/index.ts";
import { FEATURES, writeVersions } from "./large-change.ts";

const directory = mkdtempSync(join(tmpdir(), "axiom-diff-"));
process.on("exit", () => rmSync(directory, { recursive: true, force: true }));
writeVersions(directory);

/** What each changed part means to a reader. Generation fails if the diff no longer matches. */
const MEANING: Record<string, string> = {
  "state.Customers.query": "the text being searched for",
  "state.Customers.results": "the customers that match",
  "transition.Search": "runs when the text changes",
  "component.CustomerSearch": "the search box",
  "component.CustomerSearch@query": "its input field",
  "page.CustomerPage@search": "placed on the page",
  "page.CustomerPage@table": "now shows the results",
};
const UNTOUCHED = ["state.Customers.selected", "transition.ToggleSelection"];

interface FileDiff { name: string; lines: { sign: "+" | "-"; text: string }[] }

function gitDiff(): FileDiff[] {
  // Exit status 1 means "different".
  const { stdout, status } = spawnSync("git", ["diff", "--no-index", "-U0", "before", "after"], { cwd: directory, encoding: "utf8", maxBuffer: 1 << 26 });
  if (status !== 1) throw new Error("git diff failed");
  return stdout.split(/^diff --git .*\n/m).slice(1).map((part) => ({
    name: /^\+\+\+ .*\/([^/\n]+)$/m.exec(part)![1]!,
    lines: part.slice(part.indexOf("\n@@") + 1).split("\n").filter((l) => /^[+-]/.test(l)).map((l) => ({ sign: l[0] as "+" | "-", text: l.slice(1) })),
  }));
}

/** Lines that were removed in one place and added, unchanged, in another. */
function movedLines(files: FileDiff[]): number {
  const removed = new Map<string, number>();
  const all = files.flatMap((f) => f.lines);
  for (const l of all) if (l.sign === "-") removed.set(l.text.trim(), (removed.get(l.text.trim()) ?? 0) + 1);
  let moved = 0;
  for (const l of all) {
    const left = l.sign === "+" ? (removed.get(l.text.trim()) ?? 0) : 0;
    if (left > 0) moved += 2;
    if (left > 0) removed.set(l.text.trim(), left - 1);
  }
  return moved;
}

const graph = (version: string) => {
  const c = new Session().compile(directoryInput(join(directory, version, "app.axm")));
  if (!c.ok || !c.graph) throw new Error(`${version} does not compile`);
  return c.graph;
};

const files = gitDiff();
const before = graph("before"), after = graph("after");
const diff = diffGraphs(before, after);
const parts = [...diff.added, ...diff.removed, ...diff.changed];
if (parts.toSorted().join() !== Object.keys(MEANING).toSorted().join()) throw new Error(`the example changed; update MEANING: ${parts.join(", ")}`);
for (const u of UNTOUCHED) if (parts.includes(u) || !after.nodes.some((n) => n.address === u)) throw new Error(`${u} is not untouched`);

const total = files.reduce((n, f) => n + f.lines.length, 0);
const featureFiles = files.filter((f) => f.name === "customers.axm").length;
if (featureFiles !== 1) throw new Error("the feature should be in one file");
/** Scattered but repeatable, so the drawing does not point at the feature. */
const scattered = files.toSorted((a, b) => (sha256(a.name) < sha256(b.name) ? -1 : 1));
const count = (n: number) => n.toLocaleString("en-US");
/** One changed file as a tiny page: each stripe is one or more changed lines. */
const tile = (f: FileDiff) => {
  const stripes = 6;
  return `<div>${Array.from({ length: stripes }, (_, i) => {
    const line = f.lines[Math.floor((i * f.lines.length) / stripes)]!;
    return `<b class="${line.sign === "+" ? "add" : "del"}" style="width:${30 + Math.min(line.text.trim().length, 70)}%"></b>`;
  }).join("")}</div>`;
};
const row = ([address, meaning]: [string, string]) => {
  const added = diff.added.includes(address);
  return `<li><em class="${added ? "plus" : "tilde"}">${added ? "+" : "~"}</em><code>${address}</code><span>${meaning}</span></li>`;
};
const steps: [string, string, string?][] = [
  ["Developer intent", "said in the commit message"],
  [".axm source", "tracked by Git", "git"],
  ["Semantic model", "compared by axm diff", "axm"],
  ["Compiler", "rejects invalid programs"],
  ["Application", "HTML, CSS and JavaScript"],
];

const html = `<!doctype html><meta charset="utf-8"><style>
* { box-sizing: border-box; margin: 0; padding: 0; }
body { width: 1920px; height: 1080px; padding: 52px 64px 0; color: #e8edf2; font: 26px/1.35 Inter, sans-serif;
  background: #15191e; background-image: linear-gradient(#1c2228 1px, transparent 1px), linear-gradient(90deg, #1c2228 1px, transparent 1px); background-size: 40px 40px; }
h1 { font-size: 60px; font-weight: 650; letter-spacing: -1.6px; line-height: 1.1; }
.lead { margin-top: 14px; font-size: 30px; color: #a9b4c0; }
.panels { display: grid; grid-template-columns: 832px 1fr; gap: 40px; margin-top: 34px; }
.panel { height: 594px; padding: 28px 32px; background: #1b2027; border: 2px solid #2c343d; border-radius: 14px; position: relative; }
.panel.axm { border-color: #3f8fe0; }
h2 { display: flex; justify-content: space-between; align-items: baseline; font-size: 38px; font-weight: 650; letter-spacing: -.6px; }
h2 code { font-size: 27px; color: #8d99a6; font-weight: 500; }
.axm h2 { color: #6fb4ff; }
code { font-family: "JetBrains Mono", monospace; }
.files { display: grid; grid-template-columns: repeat(27, 1fr); gap: 5px; margin-top: 20px; }
.files div { height: 22px; padding: 2px; background: #252c34; border-radius: 2px; overflow: hidden; }
.files b { display: block; height: 2px; margin-bottom: 1.2px; } .del { background: #e06c75; } .add { background: #58b889; }
.note { position: absolute; left: 32px; right: 32px; bottom: 26px; font-size: 28px; }
ul { list-style: none; margin-top: 18px; }
li { display: flex; align-items: center; height: 49px; white-space: nowrap; }
li em { width: 34px; font: 700 28px "JetBrains Mono", monospace; } .plus { color: #53d3c8; } .tilde { color: #e3b562; }
li code { width: 492px; font-size: 25px; } li span { color: #b9c4cf; font-size: 25px; }
.flow { display: flex; margin-top: 38px; }
.step { position: relative; flex: 1; margin-right: 54px; } .step:last-child { margin-right: 0; }
.step div { height: 68px; display: grid; place-items: center; background: #1b2027; border: 2px solid #3a444f; border-radius: 10px; font-size: 28px; font-weight: 600; }
.step p { margin-top: 10px; text-align: center; font-size: 24px; color: #a9b4c0; white-space: nowrap; }
.step:not(:last-child)::after { content: ""; position: absolute; left: calc(100% + 8px); top: 33px; width: 32px; height: 2px; background: #8d99a6; }
.step:not(:last-child)::before { content: ""; position: absolute; left: calc(100% + 28px); top: 28px; width: 11px; height: 11px; border: solid #8d99a6; border-width: 2px 2px 0 0; transform: rotate(45deg); }
.step.axm div { border-color: #3f8fe0; color: #6fb4ff; } .step.axm p { color: #6fb4ff; }
footer { position: absolute; left: 64px; bottom: 32px; font-size: 22px; color: #8d99a6; }
</style>
<h1>Review what actually changed, not every line that moved</h1>
<p class="lead">One update, two views: customer search was added while ${FEATURES} other files were each split in two.</p>
<section class="panels">
  <div class="panel"><h2>${count(total)} lines in ${files.length} files <code>git diff</code></h2>
    <div class="files">${scattered.map(tile).join("")}</div>
    <p class="note">Customer search is in one of these files. Which one?</p></div>
  <div class="panel axm"><h2>${parts.length} parts changed <code>axm diff</code></h2>
    <ul>${Object.entries(MEANING).map(row).join("")}</ul>
    <p class="note">Not in the list, so not edited: customer selection.</p></div>
</section>
<section class="flow">${steps.map(([name, note, tag]) => `<div class="step ${tag ?? ""}"><div>${name}</div><p>${note}</p></div>`).join("")}</section>
<footer>Measured on a generated ${FEATURES}-feature AXIOM test app. ${count(movedLines(files))} of the lines only moved. A semantic diff guides code review; it does not replace it.</footer>`;

const output = process.argv[2] ?? fileURLToPath(new URL("../../docs/assets/semantic-diff.png", import.meta.url));
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 2 });
await page.setContent(html);
await page.evaluate("document.fonts.ready.then(() => {})");
const overflow = await page.evaluate("[...document.querySelectorAll('.panel, .step p, .step div, li')].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => `${e.textContent.slice(0, 60)}: ${e.scrollWidth} > ${e.clientWidth}`).join('\\n')") as string;
if (overflow !== "") throw new Error(`text does not fit:\n${overflow}`);
await page.screenshot({ path: output });
await browser.close();
process.stdout.write(`${output}: ${total} lines, ${parts.length} parts\n`);
