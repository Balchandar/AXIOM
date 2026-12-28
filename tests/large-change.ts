import { readFileSync } from "node:fs";
import { generated } from "../benchmarks/generate.ts";

type Files = Record<string, string>;

/** Adds customer search to a generated application while every other feature file is split in two. */
export function largeChange(features: number): { before: Files; after: Files } {
  const customers = (version: string) => {
    const text = readFileSync(new URL(`../examples/customer-search/axiom/${version}/app.axm`, import.meta.url), "utf8");
    return text.slice(text.indexOf("record Customer")).replace('page Home at "/"', 'page CustomerPage at "/customers"');
  };
  const source = generated(features).input.readSource;
  const app = `import { CustomerPage } from "./customers.axm"\n${source("app.axm")!}`
    .replace("design {", "design { color surface = #FFFFFF color selected = #DBEAFE")
    .replace("list {", 'list { item { link(label: "Customers", to: CustomerPage()) }');
  const before: Files = { "app.axm": app, "customers.axm": customers("before") };
  const after: Files = { "app.axm": app, "customers.axm": customers("after") };
  for (let i = 0; i < features; i++) {
    const text = source(`feature${i}.axm`)!;
    const start = text.indexOf("record "), view = text.indexOf("component ");
    before[`feature${i}.axm`] = text;
    after[`ledger${i}.axm`] = text.slice(start, view);
    after[`feature${i}.axm`] = `import { Home } from "./app.axm"\nimport { Entry${i}, Ledger${i}, Entries${i}, Load${i}, Query${i}, Select${i} } from "./ledger${i}.axm"\n\n${text.slice(view)}`;
  }
  return { before, after };
}
