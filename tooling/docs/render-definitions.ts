// Draws docs/assets/definitions-not-code.png, the picture that introduces the project: one pull request as code
// and as AXIOM definitions. The code counts come from `git diff`. The right side is the changed program text
// that `axm diff` reports, unedited.
// Usage: node tooling/docs/render-definitions.ts [output.png]
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { Session, diffGraphs, directoryInput, sha256, sourceDiff, unitAddress } from "../../compiler/src/index.ts";
import { type Files, largeChange, largeReactChange } from "./large-change.ts";

const FEATURES = 200;
const directory = mkdtempSync(join(tmpdir(), "axiom-definitions-"));
process.on("exit", () => rmSync(directory, { recursive: true, force: true }));

/** Commits the versions to `main` and `feature` of a new repository. */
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
  return { cwd, git };
}

const code = repository("code", largeReactChange(FEATURES)), axiom = repository("axiom", largeChange(FEATURES));

const patch = code.git("diff", "--no-renames", "-U0", "main", "feature").split(/^diff --git .*\n/m).slice(1).map((part) => ({
  file: /^\+\+\+ b\/(.+)$/m.exec(part)![1]!,
  lines: part.slice(part.indexOf("\n@@") + 1).split("\n").filter((l) => /^[-+]/.test(l)),
}));
const lines = (sign: string) => patch.reduce((n, f) => n + f.lines.filter((l) => l[0] === sign).length, 0);

/** The program in one commit. */
const compile = (version: string) => {
  axiom.git("checkout", "-q", version);
  const c = new Session().compile(directoryInput(join(axiom.cwd, "app.axm")));
  if (!c.ok) throw new Error(`${version} does not compile`);
  return c;
};
const before = compile("main"), after = compile("feature");
const diff = diffGraphs(before.graph!, after.graph!);

/** A named definition: a member of a state or record, or a whole declaration. */
const definition = (address: string) => /^(?:state|record)\.\w+\.\w+|^\w+\.\w+/.exec(address)?.[0] ?? address;
const changed = [...new Set([...diff.added, ...diff.changed, ...diff.removed].map(definition))];
const added = changed.filter((d) => diff.added.includes(d)).length, removed = changed.filter((d) => diff.removed.includes(d)).length;

/** Declarations that are in another file now, and otherwise the same. */
const moved = [...after.locations].filter(([address, l]) => {
  const old = before.locations.get(address);
  return unitAddress(address) === address && old && old.module !== l.module && !changed.some((d) => unitAddress(d) === address);
}).length;

/** The program text itself: every changed line, under the first line of the definition it belongs to. */
const program = sourceDiff(before, after, diff).flatMap((d) => d.lines.filter((l, at) => at === 0 || l.sign !== " "));

const escape = (s: string) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;");
const number = (n: number) => n.toLocaleString("en-US");
const MARKS = 6;
/** One changed file as a small page. Each mark stands for a sixth of its changed lines, in Git's order. */
const tiles = patch.toSorted((a, b) => (sha256(a.file) < sha256(b.file) ? -1 : 1)).map((f) => `<div>${Array.from({ length: MARKS }, (_, i) => {
  const line = f.lines[Math.floor((i * f.lines.length) / MARKS)]!;
  return `<b class="${line[0] === "+" ? "add" : "del"}" style="width:${28 + Math.min(line.trim().length, 72)}%"></b>`;
}).join("")}</div>`).join("");

const axm = program.map(({ sign, text }) => `<p class="${sign === "+" ? "new" : sign === "-" ? "old" : ""}">${sign}${escape(text)}</p>`).join("");

const steps: [string, string, string?][] = [
  ["You or AI", "write the definitions"], ["Git", "tracks every change to them"], ["AXIOM compiler", "checks them and builds the code", "axiom"], ["Web app", "ready to run in a browser"],
];
const html = `<!doctype html><meta charset="utf-8"><style>
* { box-sizing: border-box; margin: 0; padding: 0; }
body { position: relative; width: 1920px; height: 1080px; padding: 44px 60px 0; color: #e8edf2; font: 26px/1.35 Inter, sans-serif; background-color: #15191e;
  background-image: linear-gradient(#1c2228 1px, transparent 1px), linear-gradient(90deg, #1c2228 1px, transparent 1px); background-size: 40px 40px; }
h1 { font-size: 72px; font-weight: 680; letter-spacing: -2.2px; line-height: 1.08; }
.lead { margin-top: 10px; font-size: 31px; color: #b5c0cb; }
.panels { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 36px; margin-top: 26px; }
.panel { height: 690px; padding: 20px 28px; background: #1b2027; border: 2px solid #2c343d; border-radius: 14px; } .panel.axiom { border-color: #3f8fe0; }
.kind { font-size: 26px; color: #b5c0cb; }
h2 { font-size: 42px; font-weight: 650; letter-spacing: -.8px; white-space: nowrap; } h2 b { font-size: 29px; margin-left: 10px; letter-spacing: -.3px; } .axiom h2 { color: #6fb4ff; }
.plus { color: #58c596; } .minus { color: #ec7a83; } .tilde { color: #e3b562; }
.tiles { display: grid; grid-template-columns: repeat(27, 1fr); gap: 5px; margin-top: 14px; }
.tiles div { height: 28.2px; padding: 2.4px; background: #252c34; border-radius: 2px; overflow: hidden; }
.tiles b { display: block; height: 2.3px; margin-bottom: 1.7px; } .add { background: #58b889; } .del { background: #e06c75; }
.note { margin-top: 16px; font-size: 27px; font-weight: 550; white-space: nowrap; }
.axm { margin-top: 14px; border: 1px solid #2c343d; border-radius: 8px; overflow: hidden; font: 17px "JetBrains Mono", monospace; font-variant-ligatures: none; white-space: pre; }
.axm p { height: ${(492 / program.length).toFixed(2)}px; line-height: ${(492 / program.length).toFixed(2)}px; padding: 0 10px; color: #aeb9c4; }
.axm .new { background: #1b3a2d; color: #b4e6cc; } .axm .old { background: #45242a; color: #f3b9be; }
.flow { display: flex; margin-top: 22px; }
.step { position: relative; flex: 1 1 0; margin-right: 56px; } .step:last-child { margin-right: 0; }
.step div { height: 60px; display: grid; place-items: center; background: #1b2027; border: 2px solid #3a444f; border-radius: 10px; font-size: 28px; font-weight: 600; }
.step p { margin-top: 7px; text-align: center; font-size: 24px; color: #b5c0cb; white-space: nowrap; }
.step:not(:last-child)::after { content: ""; position: absolute; left: calc(100% + 9px); top: 29px; width: 32px; height: 2px; background: #8d99a6; }
.step:not(:last-child)::before { content: ""; position: absolute; left: calc(100% + 29px); top: 24px; width: 11px; height: 11px; border: solid #8d99a6; border-width: 2px 2px 0 0; transform: rotate(45deg); }
.step.axiom div { border-color: #3f8fe0; color: #6fb4ff; }
footer { position: absolute; left: 60px; bottom: 18px; font-size: 19px; color: #8d99a6; }
</style>
<h1>Review definitions, not code</h1>
<p class="lead">In AXIOM, you or AI define the app, and the compiler builds the code. Here is one pull request, seen both ways.</p>
<section class="panels">
  <div class="panel"><p class="kind">Today: a pull request full of code</p><h2>${patch.length} files changed <b class="plus">+${number(lines("+"))}</b><b class="minus">−${number(lines("-"))}</b></h2>
    <div class="tiles">${tiles}</div><p class="note">What does the app do differently now?</p></div>
  <div class="panel axiom"><p class="kind">AXIOM: the same pull request as definitions</p><h2>${changed.length} definitions <b class="plus">+${added} added</b><b class="tilde">~${changed.length - added - removed} modified</b><b class="minus">−${removed} removed</b></h2>
    <div class="axm">${axm}</div>
    <p class="note">Customer search was added. The city was removed.</p></div>
</section>
<section class="flow">${steps.map(([name, note, tag]) => `<div class="step ${tag ?? ""}"><div>${name}</div><p>${note}</p></div>`).join("")}</section>
<footer>Generated test apps with ${FEATURES} features. The right side shows the changed lines from axm diff. Plain git diff would also list ${number(moved)} definitions that only moved to other files.</footer>`;

const output = process.argv[2] ?? fileURLToPath(new URL("../../docs/assets/definitions-not-code.png", import.meta.url));
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 2 });
await page.setContent(html);
await page.evaluate("document.fonts.ready.then(() => {})");
const overflow = await page.evaluate("[...document.querySelectorAll('h1, h2, .axm, .note, .kind, .step p')].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent.slice(0, 70)).join('; ')");
if (overflow !== "") throw new Error(`text does not fit: ${overflow}`);
await page.screenshot({ path: output });
await browser.close();
process.stdout.write(`${output}\ncode: ${patch.length} files, +${lines("+")} -${lines("-")}\naxiom: ${axiom.git("diff", "--shortstat", "main", "feature").trim()}\n${changed.length} definitions: ${added} added, ${removed} removed; ${moved} declarations moved; ${program.length} lines shown\n`);
