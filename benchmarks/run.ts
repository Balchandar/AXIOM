import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { cpus, release, type } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { chromium } from "playwright";
import { checkUnit } from "../compiler/src/checker.ts";
import { type Compilation, type Input, Session, directoryInput } from "../compiler/src/index.ts";
import { parseModule } from "../compiler/src/parser.ts";
import { SymbolTable } from "../compiler/src/symbols.ts";
import { generated } from "./generate.ts";

/** Prints the measurements recorded in BASELINE.md, as Markdown. Methodology is described there. */

const print = (line = "") => process.stdout.write(`${line}\n`);
const quantile = (xs: number[], q: number) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(xs.length * q))]!;
const show = (xs: number[]) => `${quantile(xs, 0.5).toFixed(xs.some((x) => x >= 100) ? 0 : 1)} (${quantile(xs, 0.95).toFixed(xs.some((x) => x >= 100) ? 0 : 1)})`;
function sample(runs: number, action: (i: number) => void): number[] {
  for (let i = 0; i < 3; i++) action(-1 - i);
  return Array.from({ length: runs }, (_, i) => {
    globalThis.gc?.();
    const start = performance.now();
    action(i);
    return performance.now() - start;
  });
}
function compile(session: Session, input: Input): Compilation {
  const c = session.compile(input);
  if (!c.ok) throw new Error(JSON.stringify(c.diagnostics[0]));
  return c;
}
const root = join(import.meta.dirname, "..");

print(`Node ${process.version}, ${type()} ${release()}, ${cpus().length} x ${cpus()[0]?.model}`);
print();
print("| Features | Units | Source lines | Parse | Check and lower | Cold compile | Label change | Token change | No change |");
print("|---:|---:|---:|---:|---:|---:|---:|---:|---:|");
for (const n of [10, 50, 200]) {
  const { input, lines } = generated(n);
  const runs = n === 200 ? 10 : 20;
  const base = compile(new Session(), input);
  const parse = sample(runs, () => base.sources.forEach((text, path) => parseModule(path, text)));
  const check = sample(runs, () => {
    const symbols = new SymbolTable(base.modules);
    for (const m of base.modules) for (const d of m.decls) checkUnit(d, m, base.sources.get(m.path)!, symbols);
  });
  const cold = sample(runs, () => compile(new Session(), input));
  const warm = new Session();
  compile(warm, input);
  const label = sample(runs, (i) => compile(warm, generated(n, ` v${i}`).input));
  const token = sample(runs, (i) => {
    const color = `#${(0xcccccc + i).toString(16)}`;
    compile(warm, { ...input, readSource: (p) => input.readSource(p)?.replace("#CCCCCC", color) });
  });
  const same = sample(runs, () => compile(warm, input));
  print(`| ${n} | ${base.stats.units} | ${lines} | ${[parse, check, cold, label, token, same].map(show).join(" | ")} |`);
}

print();
print("| Application | app.js | app.css | runtime.js | Total | Total gzip |");
print("|---|---:|---:|---:|---:|---:|");
for (const [name, input] of [
  ["counter", directoryInput(join(root, "examples/counter/app.axm"))],
  ["enterprise-console", directoryInput(join(root, "examples/enterprise-console/app.axm"))],
  ["generated, 50 features", generated(50).input],
] as const) {
  const { files } = compile(new Session(), input);
  const parts = ["app.js", "app.css", "runtime.js", "index.html"].map((f) => Buffer.from(files.get(f) as string));
  const total = (size: (b: Buffer) => number) => parts.reduce((sum, b) => sum + size(b), 0);
  print(`| ${name} | ${parts.slice(0, 3).map((b) => b.length).join(" | ")} | ${total((b) => b.length)} | ${total((b) => gzipSync(b, { level: 9 }).length)} |`);
}

// ---- browser ----

const table = compile(new Session(), directoryInput(join(root, "benchmarks/table.axm"))).files;
const native = readFileSync(join(root, "benchmarks/table.html"), "utf8");
let rowCount = 1000;
const server = createServer((request, response) => {
  if (request.url === "/api/rows") return void response.end(JSON.stringify(Array.from({ length: rowCount }, (_, i) => ({ id: i + 1, label: `row ${i + 1}`, count: 0 }))));
  if (request.url === "/native") return void response.writeHead(200, { "content-type": "text/html" }).end(native);
  const name = request.url === "/" ? "index.html" : request.url!.slice(1);
  response.writeHead(200, { "content-type": name.endsWith(".js") ? "text/javascript" : name.endsWith(".css") ? "text/css" : "text/html" }).end(table.get(name));
}).listen(0, "127.0.0.1");
await new Promise((resolve) => server.once("listening", resolve));
const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const browser = await chromium.launch();

async function measure(path: string) {
  const page = await browser.newPage();
  const loads: number[] = [];
  for (let i = 0; i < 11; i++) {
    await page.goto(url + path);
    await page.locator("table").waitFor({ state: "attached" });
    const paint = await page.waitForFunction(() => performance.getEntriesByName("first-contentful-paint")[0]?.startTime);
    loads.push((await paint.jsonValue())!);
  }
  const cdp = await page.context().newCDPSession(page);
  const heap = async () => {
    await cdp.send("HeapProfiler.collectGarbage");
    return (await cdp.send("Runtime.getHeapUsage")).usedSize;
  };
  const before = await heap();
  await page.evaluate(() => (document.querySelector("button") as HTMLElement).click());
  await page.waitForFunction((n) => document.querySelectorAll("tr").length === n, rowCount);
  const memory = ((await heap()) - before) / 1024;
  const result = await page.evaluate(async (size) => {
    const button = (name: string) => [...document.querySelectorAll("button")].find((b) => b.textContent === name)!;
    const settled = async (n: number) => {
      while (document.querySelectorAll("tr").length !== n) await new Promise((r) => setTimeout(r));
    };
    /** Script plus forced style and layout, for one synchronous interaction. */
    const time = (act: () => void) => {
      const start = performance.now();
      act();
      document.body.getBoundingClientRect();
      return performance.now() - start;
    };
    const many = (act: (i: number) => void) => Array.from({ length: 23 }, (_, i) => time(() => act(i))).slice(3);
    const selects = [...document.querySelectorAll("td button")] as HTMLElement[];
    const select = many((i) => selects[(i * 37) % selects.length]!.click());
    const bump = many(() => button("bump").click());
    const reverse = many(() => button("reverse").click());
    const clear: number[] = [];
    for (let i = 0; i < 8; i++) {
      clear.push(time(() => button("clear").click()));
      button("load").click();
      await settled(size);
    }
    return { select, bump, reverse, clear };
  }, rowCount);
  await page.close();
  return { loads, memory, ...result };
}

print();
print(`Chromium ${browser.version()}, headless`);
print();
print("| Rows | Implementation | First contentful paint | Select one | Change every 10th | Reverse | Clear | Heap, KiB |");
print("|---:|---|---:|---:|---:|---:|---:|---:|");
for (rowCount of [1000, 5000]) {
  for (const [name, path] of [["AXIOM", "/"], ["hand-written DOM", "/native"]] as const) {
    const m = await measure(path);
    print(`| ${rowCount} | ${name} | ${[m.loads, m.select, m.bump, m.reverse, m.clear].map(show).join(" | ")} | ${m.memory.toFixed(0)} |`);
  }
}
await browser.close();
server.close();
