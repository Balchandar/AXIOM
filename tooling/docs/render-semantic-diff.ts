// Draws docs/assets/semantic-diff.png: one update as a Git diff of React code, and as `axm diff` on the
// same update in AXIOM. Everything shown is measured on the repositories built by large-change.ts.
// Usage: node tooling/docs/render-semantic-diff.ts [output.png]
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { FEATURES, writeRepositories } from "./large-change.ts";

/** The reader's words for each changed part. Generation fails if the diff no longer matches. */
const MEANING: Record<string, string> = {
  "state.Customers.query": "remembers the search text",
  "state.Customers.results": "customers that match it",
  "transition.Search": "runs as the text changes",
  "component.CustomerSearch": "the search box",
  "component.CustomerSearch@query": "its input field",
  "page.CustomerPage@search": "placed on the page",
  "page.CustomerPage@table": "now lists the matches",
};
const UNTOUCHED = ["state.Customers.selected", "transition.ToggleSelection"];
/** The first file in view on the left. Git lists files by name, so this is partway through. */
const SCROLLED_TO = "feature117.tsx";
const FILES_SHOWN = 13, LINES_SHOWN = 16, LINES_BEFORE_ADDITION = 12;

const directory = mkdtempSync(join(tmpdir(), "axiom-diff-"));
process.on("exit", () => rmSync(directory, { recursive: true, force: true }));
writeRepositories(directory);

const run = (repository: string, command: string, ...args: string[]) =>
  execFileSync(command, args, { cwd: join(directory, repository), encoding: "utf8", maxBuffer: 1 << 28 });
const axm = (...args: string[]) => run("axiom", process.execPath, fileURLToPath(new URL("../cli/axm.ts", import.meta.url)), ...args);

interface Counts { files: { name: string; added: number; removed: number }[]; added: number; removed: number }
function counts(repository: string): Counts {
  const files = run(repository, "git", "diff", "--no-renames", "--numstat", "main", "feature").trim().split("\n").map((line) => {
    const [added, removed, name] = line.split("\t") as [string, string, string];
    return { name, added: Number(added), removed: Number(removed) };
  });
  const sum = (key: "added" | "removed") => files.reduce((n, f) => n + f[key], 0);
  return { files, added: sum("added"), removed: sum("removed") };
}

const react = counts("react"), axiom = counts("axiom");
const versions = ["main:app.axm", "feature:app.axm"];
const diff = JSON.parse(axm("diff", ...versions, "--json")) as { added: string[]; removed: string[]; changed: string[]; affected: string[] };
const parts = [...diff.added, ...diff.removed, ...diff.changed];
if (parts.toSorted().join() !== Object.keys(MEANING).toSorted().join()) throw new Error(`the example changed; update MEANING: ${parts.join(", ")}`);
for (const address of UNTOUCHED) {
  axm("inspect", ...[join(directory, "axiom/app.axm"), address]); // fails if there is no such part
  if (parts.includes(address) || diff.affected.includes(address)) throw new Error(`${address} is not untouched`);
}

const escape = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;");
const number = (n: number) => n.toLocaleString("en-US");
const tally = (c: { added: number; removed: number }) => `<b class="plus">+${number(c.added)}</b> <b class="minus">−${number(c.removed)}</b>`;

const start = react.files.findIndex((f) => f.name === SCROLLED_TO);
const listed = react.files.slice(start, start + FILES_SHOWN);
const hunk = run("react", "git", "diff", "--no-renames", "main", "feature", "--", SCROLLED_TO).split("\n").slice(4).filter((l) => !l.startsWith("@@"));
const from = Math.max(0, hunk.findIndex((l) => l[0] === "+") - LINES_BEFORE_ADDITION);
const code = hunk.slice(from, from + LINES_SHOWN).map((l) => `<p class="${l[0] === "+" ? "add" : l[0] === "-" ? "del" : ""}">${escape(l) || " "}</p>`).join("");

const row = ([address, meaning]: [string, string]) => {
  const added = diff.added.includes(address);
  return `<li class="${added ? "add" : ""}"><em class="${added ? "plus" : "tilde"}">${added ? "+" : "~"}</em><code>${address}</code><span>${meaning}</span></li>`;
};
const steps: [string, string, string?][] = [
  ["AI agent or developer", "writes the change"],
  ["Git", "stores and merges the source files"],
  ["axm diff", "reads both commits as meaning", "axm"],
  ["Reviewer", "sees the change, then checks the code"],
];

const html = `<!doctype html><meta charset="utf-8"><style>
* { box-sizing: border-box; margin: 0; padding: 0; }
body { position: relative; width: 1920px; height: 1080px; padding: 46px 60px 0; color: #e8edf2; font: 26px/1.35 Inter, sans-serif; background-color: #15191e;
  background-image: linear-gradient(#1c2228 1px, transparent 1px), linear-gradient(90deg, #1c2228 1px, transparent 1px); background-size: 40px 40px; }
h1 { font-size: 60px; font-weight: 650; letter-spacing: -1.6px; line-height: 1.1; }
.lead { margin-top: 12px; font-size: 30px; color: #a9b4c0; }
.panels { display: grid; grid-template-columns: 1fr 1fr; gap: 36px; margin-top: 30px; }
.panel { position: relative; height: 640px; padding: 24px 30px; background: #1b2027; border: 2px solid #2c343d; border-radius: 14px; overflow: hidden; }
.panel.axm { border-color: #3f8fe0; }
.kind { font-size: 25px; color: #a9b4c0; display: flex; justify-content: space-between; } .kind code { color: #8d99a6; font-size: 24px; }
h2 { margin-top: 4px; font-size: 42px; font-weight: 650; letter-spacing: -.8px; white-space: nowrap; } h2 b { font-size: 34px; margin-left: 10px; letter-spacing: 0; }
.axm h2 { color: #6fb4ff; }
.plus { color: #58c596; } .minus { color: #ec7a83; } .tilde { color: #e3b562; }
code, .files, .code { font-family: "JetBrains Mono", monospace; font-variant-ligatures: none; }
.diff { display: grid; grid-template-columns: 306px 1fr; margin-top: 16px; height: 424px; border: 1px solid #2c343d; border-radius: 8px; overflow: hidden; }
.files { padding: 10px 14px; font-size: 18px; border-right: 1px solid #2c343d; color: #b9c4cf; }
.files p { display: flex; height: 28.4px; } .files p :first-child { flex: 1; } .files p b { margin-left: 8px; font-weight: 500; }
.files .more { margin-top: 5px; color: #e8edf2; font-weight: 600; font-size: 20px; }
.code { font-size: 18px; white-space: pre; overflow: hidden; } .code p { height: 26.5px; line-height: 26.5px; padding: 0 12px; color: #8d99a6; }
.code .add { background: #1b3a2d; color: #a8dfc4; } .code .del { background: #45242a; color: #f0b0b5; }
.note { white-space: nowrap; position: absolute; left: 30px; right: 30px; bottom: 24px; font-size: 28px; font-weight: 550; }
ul { list-style: none; margin-top: 16px; border: 1px solid #2c343d; border-radius: 8px; overflow: hidden; }
li { display: flex; align-items: center; height: 47px; padding: 0 14px; white-space: nowrap; }
li.add { background: #1b3a2d; } li.del { background: #45242a; }
li em { width: 32px; font: 700 28px "JetBrains Mono", monospace; }
li code { width: 456px; font-size: 24px; } li span { color: #c3cdd7; font-size: 24px; }
li.value code { width: auto; padding-left: 32px; } li.add.value code { color: #a8dfc4; } li.del.value code { color: #f0b0b5; }
.flow { display: flex; margin-top: 28px; }
.step { position: relative; flex: 1; margin-right: 56px; } .step:last-child { margin-right: 0; }
.step div { height: 60px; display: grid; place-items: center; background: #1b2027; border: 2px solid #3a444f; border-radius: 10px; font-size: 27px; font-weight: 600; }
.step p { margin-top: 8px; text-align: center; font-size: 23px; color: #a9b4c0; white-space: nowrap; }
.step:not(:last-child)::after { content: ""; position: absolute; left: calc(100% + 9px); top: 29px; width: 32px; height: 2px; background: #8d99a6; }
.step:not(:last-child)::before { content: ""; position: absolute; left: calc(100% + 29px); top: 24px; width: 11px; height: 11px; border: solid #8d99a6; border-width: 2px 2px 0 0; transform: rotate(45deg); }
.step.axm div { border-color: #3f8fe0; color: #6fb4ff; } .step.axm p { color: #6fb4ff; }
footer { position: absolute; left: 60px; bottom: 24px; font-size: 21px; color: #8d99a6; }
</style>
<h1>When AI writes the pull request, can you see what changed?</h1>
<p class="lead">The same update in Git, twice: customer search was added while ${FEATURES} other files were reorganised.</p>
<section class="panels">
  <div class="panel"><p class="kind">TypeScript and React <code>git diff main feature</code></p>
    <h2>${react.files.length} files changed ${tally(react)}</h2>
    <div class="diff"><div class="files">${listed.map((f) => `<p><span>${f.name}</span><b class="plus">+${f.added}</b><b class="minus">−${f.removed}</b></p>`).join("")}<p class="more">and ${react.files.length - listed.length} more files</p></div>
    <div class="code">${code}</div></div>
    <p class="note">Where is the search? Is customer selection still intact?</p></div>
  <div class="panel axm"><p class="kind">AXIOM <code>axm diff ${versions.join(" ")}</code></p>
    <h2>${parts.length} parts changed <b class="plus">+${diff.added.length} added</b> <b class="tilde">~${diff.changed.length} changed</b></h2>
    <ul>${Object.entries(MEANING).map(row).join("")}
      <li class="del value"><em class="minus">−</em><code>customers: Customers.sorted</code></li><li class="add value"><em class="plus">+</em><code>customers: Customers.results</code></li></ul>
    <p class="note">Search was added. Customer selection was not edited.</p></div>
</section>
<section class="flow">${steps.map(([name, note, tag]) => `<div class="step ${tag ?? ""}"><div>${name}</div><p>${note}</p></div>`).join("")}</section>
<footer>Measured on generated ${FEATURES}-feature test apps. axm diff works only on apps written in AXIOM. It guides code review; it does not replace it.</footer>`;
if (!axm("diff", ...versions).includes("-     customers: Customers.sorted\n+     customers: Customers.results\n")) throw new Error("the detail line no longer matches the diff");

const output = process.argv[2] ?? fileURLToPath(new URL("../../docs/assets/semantic-diff.png", import.meta.url));
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 2 });
await page.setContent(html);
await page.evaluate("document.fonts.ready.then(() => {})");
const overflow = await page.evaluate("[...document.querySelectorAll('h2, .kind, .note, .files p, .step p, .step div, li')].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent).join(', ')");
if (overflow !== "") throw new Error(`text does not fit: ${overflow}`);
await page.screenshot({ path: output });
await browser.close();
process.stdout.write(`${output}\nreact: ${react.files.length} files, +${react.added} -${react.removed}\naxiom: ${axiom.files.length} files, +${axiom.added} -${axiom.removed}, ${parts.length} parts\n`);
