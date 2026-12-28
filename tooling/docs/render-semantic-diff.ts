// Draws docs/assets/semantic-diff.png: one update as a Git diff of React code, and as the program lines
// that `git diff-axiom` prints for the same update in AXIOM. Everything shown is measured on the repositories built by large-change.ts.
// Usage: node tooling/docs/render-semantic-diff.ts [output.png]
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { FEATURES, writeRepositories } from "./large-change.ts";

/** The first file in view on the left. Git lists files by name, so this is partway through. */
const SCROLLED_TO = "feature117.tsx";
const FILES_SHOWN = 15, LINES_SHOWN = 18, LINES_BEFORE_ADDITION = 13;

const directory = mkdtempSync(join(tmpdir(), "axiom-diff-"));
process.on("exit", () => rmSync(directory, { recursive: true, force: true }));
writeRepositories(directory);

const run = (repository: string, command: string, ...args: string[]) =>
  execFileSync(command, args, { cwd: join(directory, repository), encoding: "utf8", maxBuffer: 1 << 28 });
// The Git command from the README, set up in this repository only.
const cli = fileURLToPath(new URL("../cli/axm.ts", import.meta.url));
run("axiom", "git", "config", "alias.diff-axiom", `!f() { "${process.execPath}" "${cli}" diff "$1:app.axm" "$2:app.axm"; }; f`);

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
/** The first line is the summary. Unchanged lines around each change are left out of the picture. */
const [summary, ...printed] = run("axiom", "git", "diff-axiom", "main", "feature").trimEnd().split("\n") as [string, ...string[]];
const [, declarations, added, removed] = /^(\d+) declarations changed, \+(\d+) -(\d+)$/.exec(summary)!;
const program = printed.filter((l) => /^[-+@]/.test(l));

const escape = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;");
const number = (n: number) => n.toLocaleString("en-US");
const tally = (c: { added: number; removed: number }) => `<b class="plus">+${number(c.added)}</b> <b class="minus">−${number(c.removed)}</b>`;

const start = react.files.findIndex((f) => f.name === SCROLLED_TO);
const listed = react.files.slice(start, start + FILES_SHOWN);
const hunk = run("react", "git", "diff", "--no-renames", "main", "feature", "--", SCROLLED_TO).split("\n").slice(4).filter((l) => !l.startsWith("@@"));
const from = Math.max(0, hunk.findIndex((l) => l[0] === "+") - LINES_BEFORE_ADDITION);
const show = (lines: string[]) => lines.map((l) => `<p class="${l[0] === "+" ? "add" : l[0] === "-" ? "del" : l[0] === "@" ? "head" : ""}">${escape(l) || " "}</p>`).join("");

const steps: [string, string, string?][] = [
  ["AI agent or developer", "writes the change"],
  ["Git", "stores and merges the source files"],
  ["Git diff for AXIOM", "leaves out code that only moved", "axm"],
  ["Reviewer", "reads the real change"],
];

const html = `<!doctype html><meta charset="utf-8"><style>
* { box-sizing: border-box; margin: 0; padding: 0; }
body { position: relative; width: 1920px; height: 1080px; padding: 46px 60px 0; color: #e8edf2; font: 26px/1.35 Inter, sans-serif; background-color: #15191e;
  background-image: linear-gradient(#1c2228 1px, transparent 1px), linear-gradient(90deg, #1c2228 1px, transparent 1px); background-size: 40px 40px; }
h1 { font-size: 60px; font-weight: 650; letter-spacing: -1.6px; line-height: 1.1; }
.lead { margin-top: 12px; font-size: 30px; color: #a9b4c0; }
.panels { display: grid; grid-template-columns: 1fr 1fr; gap: 36px; margin-top: 30px; }
.panel { position: relative; height: 684px; padding: 24px 30px; background: #1b2027; border: 2px solid #2c343d; border-radius: 14px; overflow: hidden; }
.panel.axm { border-color: #3f8fe0; }
.kind { font-size: 25px; color: #a9b4c0; display: flex; justify-content: space-between; } .kind code { color: #8d99a6; font-size: 24px; }
h2 { margin-top: 4px; font-size: 42px; font-weight: 650; letter-spacing: -.8px; white-space: nowrap; } h2 b { font-size: 34px; margin-left: 10px; letter-spacing: 0; }
.axm h2 { color: #6fb4ff; }
.plus { color: #58c596; } .minus { color: #ec7a83; } 
code, .files, .code { font-family: "JetBrains Mono", monospace; font-variant-ligatures: none; }
.diff { display: grid; grid-template-columns: 306px 1fr; margin-top: 14px; height: 474px; border: 1px solid #2c343d; border-radius: 8px; overflow: hidden; }
.files { padding: 10px 14px; font-size: 18px; border-right: 1px solid #2c343d; color: #b9c4cf; }
.files p { display: flex; height: 28.4px; } .files p :first-child { flex: 1; } .files p b { margin-left: 8px; font-weight: 500; }
.files .more { margin-top: 5px; color: #e8edf2; font-weight: 600; font-size: 20px; }
.code { font-size: 17.5px; white-space: pre; overflow: hidden; } .code p { height: 26.3px; line-height: 26.3px; padding: 0 10px; color: #8d99a6; }
.code .add { background: #1b3a2d; color: #a8dfc4; } .code .del { background: #45242a; color: #f0b0b5; }
.note { white-space: nowrap; position: absolute; left: 30px; right: 30px; bottom: 24px; font-size: 28px; font-weight: 550; }
.diff.whole { grid-template-columns: 1fr; }
.code .head { color: #6fb4ff; background: #1d2b3a; }
.flow { display: flex; margin-top: 24px; }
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
    <div class="code">${show(hunk.slice(from, from + LINES_SHOWN))}</div></div>
    <p class="note">Where is the search? Is customer selection still intact?</p></div>
  <div class="panel axm"><p class="kind">AXIOM <code>git diff-axiom main feature</code></p>
    <h2>${declarations} declarations changed ${tally({ added: Number(added), removed: Number(removed) })}</h2>
    <div class="diff whole"><div class="code">${show(program)}</div></div>
    <p class="note">The whole change, without moved code and imports.</p></div>
</section>
<section class="flow">${steps.map(([name, note, tag]) => `<div class="step ${tag ?? ""}"><div>${name}</div><p>${note}</p></div>`).join("")}</section>
<footer>Measured on generated ${FEATURES}-feature test apps. Git stores ${axiom.files.length} changed files in both. diff-axiom is a Git command that hides code that only moved, for AXIOM programs.</footer>`;
const output = process.argv[2] ?? fileURLToPath(new URL("../../docs/assets/semantic-diff.png", import.meta.url));
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 2 });
await page.setContent(html);
await page.evaluate("document.fonts.ready.then(() => {})");
const overflow = await page.evaluate("[...document.querySelectorAll('h2, .kind, .note, .whole .code, .files p, .step p, .step div')].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent).join(', ')");
if (overflow !== "") throw new Error(`text does not fit: ${overflow}`);
await page.screenshot({ path: output });
await browser.close();
process.stdout.write(`${output}\nreact: ${react.files.length} files, +${react.added} -${react.removed}\naxiom: ${axiom.files.length} files, +${axiom.added} -${axiom.removed}, ${summary}\n`);
