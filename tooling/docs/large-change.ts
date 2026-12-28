// The change in examples/semantic-diff at the size of a large application: customer search is added
// while every other feature file is split in two. The other features are generated.
// Usage: node tooling/docs/large-change.ts <directory>    writes <directory>/before and <directory>/after
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { generated } from "../../benchmarks/generate.ts";

export const FEATURES = 200;
export type Files = Record<string, string>;

const example = (path: string) => readFileSync(new URL(`../../examples/semantic-diff/${path}`, import.meta.url), "utf8");

/** The example's customer list as one feature module, without the parts that belong to the application. */
function customers(sources: string[]): string {
  const text = sources.join("\n").replace(/^import .*\n/gm, "");
  return text.slice(text.indexOf("record Customer")).replace('page Home at "/"', 'page CustomerPage at "/customers"').replace(/\n{3,}/g, "\n\n");
}

export function largeChange(features = FEATURES): { before: Files; after: Files } {
  const source = generated(features).input.readSource;
  const app = `import { CustomerPage } from "./customers.axm"\n${source("app.axm")!}`
    .replace("design {", "design { color surface = #FFFFFF color selected = #DBEAFE")
    .replace("list {", 'list { item { link(label: "Customers", to: CustomerPage()) }');
  const before: Files = { "app.axm": app, "customers.axm": customers([example("before/app.axm")]) };
  // The page comes last, so that Git sees the smallest possible change in this file.
  const [entry, data, search, table] = ["app", "customers", "search", "table"].map((n) => example(`after/${n}.axm`)) as [string, string, string, string];
  const page = entry.slice(entry.indexOf("page Home"));
  const after: Files = { "app.axm": app, "customers.axm": customers([data, table, search, page]) };
  for (let i = 0; i < features; i++) {
    const text = source(`feature${i}.axm`)!;
    before[`feature${i}.axm`] = text;
    const start = text.indexOf("record "), view = text.indexOf("component ");
    after[`ledger${i}.axm`] = text.slice(start, view).trimEnd() + "\n";
    after[`feature${i}.axm`] = `import { Home } from "./app.axm"\nimport { Entry${i}, Ledger${i}, Entries${i}, Load${i}, Query${i}, Select${i} } from "./ledger${i}.axm"\n\n${text.slice(view)}`;
  }
  return { before, after };
}

export function writeVersions(directory: string, features = FEATURES): void {
  for (const [version, files] of Object.entries(largeChange(features))) {
    mkdirSync(join(directory, version), { recursive: true });
    for (const [name, text] of Object.entries(files)) writeFileSync(join(directory, version, name), text);
  }
}

if (import.meta.main) {
  if (process.argv[2] === undefined) throw new Error("usage: node tooling/docs/large-change.ts <directory>");
  writeVersions(process.argv[2]);
}
