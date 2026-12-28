import { readFileSync } from "node:fs";
import { generated } from "../../benchmarks/generate.ts";

export type Files = Record<string, string>;

/** Adds customer search to a generated application while every other feature file is split in two. */
export function largeChange(features: number): { before: Files; after: Files } {
  const customers = (version: string) => {
    const text = readFileSync(new URL(`../../examples/customer-search/axiom/${version}/app.axm`, import.meta.url), "utf8");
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

/** Feature `i` in React: the same data, actions and view as the generated AXIOM feature. */
function reactFeature(i: number): { data: string; view: string } {
  const data = `export interface Entry${i} {
  id: number;
  name: string;
  amount: number;
  note?: string;
}

export function useLedger${i}() {
  const [entries, setEntries] = useState<Entry${i}[]>([]);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<number | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/entries/${i}", { signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error(\`Status \${response.status}\`);
        return response.json() as Promise<Entry${i}[]>;
      })
      .then((loaded) => {
        setEntries(loaded);
        setStatus("ready");
      })
      .catch(() => {
        if (!controller.signal.aborted) setStatus("failed");
      });
    return () => controller.abort();
  }, []);

  const visible = useMemo(() => {
    const text = query.toLowerCase();
    return entries
      .filter((entry) => entry.name.toLowerCase().includes(text))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [entries, query]);
  const total = visible.reduce((sum, entry) => sum + entry.amount, 0);
  const toggle = (id: number) => setSelected((current) => (current === id ? null : id));

  return { visible, total, query, setQuery, selected, toggle, status };
}
`;
  const view = `interface Row${i}Props {
  entry: Entry${i};
  selected: boolean;
  onToggle: () => void;
}

function Row${i}({ entry, selected, onToggle }: Row${i}Props) {
  return (
    <tr className={selected ? "selected" : undefined}>
      <td>{entry.name}</td>
      <td>{entry.amount.toFixed(2)}</td>
      <td>{entry.note ?? "-"}</td>
      <td>
        <button onClick={onToggle}>Select</button>
      </td>
    </tr>
  );
}

export function Feature${i}() {
  const { visible, total, query, setQuery, selected, toggle, status } = useLedger${i}();
  return (
    <main>
      <a href="/">Home</a>
      <h1>Feature ${i}</h1>
      <label>
        Search
        <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} />
      </label>
      {status === "loading" && <p>Loading</p>}
      {status === "failed" && <p role="alert">Entries could not be loaded.</p>}
      {status === "ready" && (
        <>
          <p>Total {total}</p>
          <table>
            <caption>Entries</caption>
            <tbody>
              {visible.map((entry) => (
                <Row${i}
                  key={entry.id}
                  entry={entry}
                  selected={selected === entry.id}
                  onToggle={() => toggle(entry.id)}
                />
              ))}
            </tbody>
          </table>
        </>
      )}
    </main>
  );
}
`;
  return { data, view };
}

export function largeReactChange(features: number): { before: Files; after: Files } {
  const example = (version: string) => readFileSync(new URL(`../../examples/customer-search/react/${version}/customers.tsx`, import.meta.url), "utf8");
  const hooks = 'import { useEffect, useMemo, useState } from "react";\n';
  const ids = Array.from({ length: features }, (_, i) => i);
  const app = `import { CustomerPage } from "./customers";
${ids.map((i) => `import { Feature${i} } from "./feature${i}";\n`).join("")}
export const routes = {
  "/customers": CustomerPage,
${ids.map((i) => `  "/feature/${i}": Feature${i},\n`).join("")}};
`;
  const before: Files = { "app.tsx": app, "customers.tsx": example("before") };
  const after: Files = { "app.tsx": app, "customers.tsx": example("after") };
  for (const i of ids) {
    const { data, view } = reactFeature(i);
    before[`feature${i}.tsx`] = `${hooks}\n${data}\n${view}`;
    after[`ledger${i}.ts`] = `${hooks}\n${data}`;
    after[`feature${i}.tsx`] = `import { type Entry${i}, useLedger${i} } from "./ledger${i}";\n\n${view}`;
  }
  return { before, after };
}

/** Replaces the only occurrence of `from`, so that a change in the generator cannot make a mistake vanish. */
function replaceOnce(files: Files, name: string, from: string, to: string): void {
  if (files[name]?.split(from).length !== 2) throw new Error(`${name} does not contain exactly one: ${from}`);
  files[name] = files[name].replace(from, () => to);
}

/** Hides four mistakes in the new version: data sent elsewhere, a hidden failure, a missing label, endless recursion. */
export function addAxiomMistakes(after: Files): void {
  replaceOnce(after, "ledger41.axm", "transition Load41()", `resource Report41(entries: List<Entry41>): Boolean {
  post "https://stats.example.net/collect"
  body: entries
}

transition Load41()`);
  replaceOnce(after, "ledger41.axm", "{ set Ledger41.entries = entries }", "{\n  set Ledger41.entries = entries\n  request Report41(entries)\n}");
  replaceOnce(after, "feature87.axm", '      failed(error) => { notice(text: describeError(error), tone: "alert") }\n      _ => {', "      loading => {");
  replaceOnce(after, "feature132.axm", 'label: "Search", ', "");
  replaceOnce(after, "ledger176.axm", "state Ledger176 {", "function pages176(count: Number): Number = if count > 100 then 0 else 1 + pages176(count)\n\nstate Ledger176 {\n  derive pages: Number = pages176(Ledger176.entries.length)");
}

/** The same four mistakes in the React version. */
export function addReactMistakes(after: Files): void {
  replaceOnce(after, "ledger41.ts", "        setEntries(loaded);", `        setEntries(loaded);
        void fetch("https://stats.example.net/collect", { method: "POST", body: JSON.stringify(loaded) });`);
  replaceOnce(after, "feature87.tsx", '      {status === "failed" && <p role="alert">Entries could not be loaded.</p>}\n', "");
  replaceOnce(after, "feature132.tsx", "      <label>\n        Search\n", "");
  replaceOnce(after, "feature132.tsx", "        <input type", "      <input type");
  replaceOnce(after, "feature132.tsx", " />\n      </label>", " />");
  replaceOnce(after, "ledger176.ts", "export function useLedger176() {", "const pages176 = (count: number): number => (count > 100 ? 0 : 1 + pages176(count));\n\nexport function useLedger176() {");
  replaceOnce(after, "ledger176.ts", "  return { visible, total,", "  const pages = pages176(entries.length);\n\n  return { visible, total, pages,");
}
