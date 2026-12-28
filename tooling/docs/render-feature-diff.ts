// Draws docs/assets/feature-diff.png: customer search added to the same app in React and in AXIOM, as plain
// `git diff` shows it. Usage: node tooling/docs/render-feature-diff.ts [output.png]
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const example = fileURLToPath(new URL("../../examples/customer-search", import.meta.url));
const directory = mkdtempSync(join(tmpdir(), "axiom-diff-"));
process.on("exit", () => rmSync(directory, { recursive: true, force: true }));

/** Commits the two versions to `main` and `feature`, then asks Git for the difference. */
function gitDiff(language: string, file: string): { added: number; removed: number; lines: string[] } {
  const cwd = join(directory, language);
  mkdirSync(cwd);
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=example", "-c", "user.email=example@example.com", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8", stdio: "pipe" });
  git("init", "-q", "-b", "main");
  for (const version of ["before", "after"]) {
    if (version === "after") git("checkout", "-q", "-b", "feature");
    copyFileSync(join(example, language, version, file), join(cwd, file));
    git("add", "-A");
    git("commit", "-q", "-m", version);
  }
  const [added, removed] = git("diff", "--numstat", "main", "feature").split("\t").map(Number) as [number, number];
  return { added, removed, lines: git("diff", "-U0", "main", "feature").trimEnd().split("\n").slice(4) };
}

const escape = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;");
const panel = (name: string, language: string, file: string) => {
  const { added, removed, lines } = gitDiff(language, file);
  process.stdout.write(`${name}: +${added} -${removed}\n`);
  const code = lines.map((l) => {
    // Git repeats the enclosing line after the second @@; the position is enough here.
    const text = l.startsWith("@@") ? /^@@ .*? @@/.exec(l)![0] : l;
    return `<p class="${l[0] === "+" ? "add" : l[0] === "-" ? "del" : "head"}">${escape(text)}</p>`;
  }).join("");
  return `<div class="panel ${language}"><h2>${name} <b class="plus">+${added}</b> <b class="minus">−${removed}</b><code>${file}</code></h2><div class="code">${code}</div></div>`;
};

const html = `<!doctype html><meta charset="utf-8"><style>
* { box-sizing: border-box; margin: 0; padding: 0; }
body { position: relative; width: 1920px; height: 1080px; padding: 40px 60px 0; color: #e8edf2; font: 26px/1.35 Inter, sans-serif; background-color: #15191e;
  background-image: linear-gradient(#1c2228 1px, transparent 1px), linear-gradient(90deg, #1c2228 1px, transparent 1px); background-size: 40px 40px; }
h1 { font-size: 58px; font-weight: 650; letter-spacing: -1.5px; line-height: 1.1; }
.lead { margin-top: 8px; font-size: 29px; color: #a9b4c0; } code, .code { font-family: "JetBrains Mono", monospace; font-variant-ligatures: none; }
.lead code { font-size: 26px; color: #e8edf2; }
.panels { display: grid; grid-template-columns: 980px 1fr; gap: 32px; margin-top: 24px; }
.panel { height: 830px; padding: 20px 22px; background: #1b2027; border: 2px solid #2c343d; border-radius: 14px; } .panel.axiom { border-color: #3f8fe0; }
h2 { display: flex; align-items: baseline; gap: 18px; font-size: 40px; font-weight: 650; letter-spacing: -.6px; } .axiom h2 { color: #6fb4ff; }
h2 b { font-size: 38px; } h2 code { margin-left: auto; font-size: 23px; font-weight: 400; letter-spacing: 0; color: #8d99a6; }
.plus { color: #58c596; } .minus { color: #ec7a83; }
.code { margin-top: 14px; border: 1px solid #2c343d; border-radius: 8px; overflow: hidden; font-size: 15.9px; white-space: pre; }
.code p { height: 24.6px; line-height: 24.6px; padding: 0 8px; } .add { background: #1b3a2d; color: #b4e6cc; } .del { background: #45242a; color: #f3b9be; } .head { color: #6fb4ff; background: #1d2b3a; }
footer { position: absolute; left: 60px; bottom: 20px; font-size: 21px; color: #8d99a6; }
</style>
<h1>One feature, one Git diff: React and AXIOM</h1>
<p class="lead">Customer search added to the same small app. Every changed line, from <code>git diff -U0 main feature</code></p>
<section class="panels">${panel("React", "react", "customers.tsx")}${panel("AXIOM", "axiom", "app.axm")}</section>
<footer>One small example written for this comparison, not a benchmark. Both versions are in examples/customer-search.</footer>`;

const output = process.argv[2] ?? fileURLToPath(new URL("../../docs/assets/feature-diff.png", import.meta.url));
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 2 });
await page.setContent(html);
await page.evaluate("document.fonts.ready.then(() => {})");
const overflow = await page.evaluate("[...document.querySelectorAll('.panel, .code, h2')].filter((e) => e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1).map((e) => `${e.className || e.tagName} ${e.scrollWidth}x${e.scrollHeight} in ${e.clientWidth}x${e.clientHeight}`).join(', ')");
if (overflow !== "") throw new Error(`text does not fit: ${overflow}`);
await page.screenshot({ path: output });
await browser.close();
