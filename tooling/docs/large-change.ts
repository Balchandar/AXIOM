// The change in examples/semantic-diff at the size of a large application: customer search is added
// while every other feature file is split in two. The other features are generated.
// The same application and the same change exist in AXIOM and in TypeScript with React.
// Usage: node tooling/docs/large-change.ts <directory>    creates <directory>/axiom and <directory>/react,
// each a Git repository with the old version on `main` and the new one on `feature`.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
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

export function largeReactChange(features = FEATURES): { before: Files; after: Files } {
  const hooks = 'import { useEffect, useMemo, useState } from "react";\n';
  const ids = Array.from({ length: features }, (_, i) => i);
  const app = `import { CustomerPage } from "./customers";
${ids.map((i) => `import { Feature${i} } from "./feature${i}";\n`).join("")}
export const routes = {
  "/customers": CustomerPage,
${ids.map((i) => `  "/feature/${i}": Feature${i},\n`).join("")}};
`;
  const before: Files = { "app.tsx": app, "customers.tsx": example("react/before/customers.tsx") };
  const after: Files = { "app.tsx": app, "customers.tsx": example("react/after/customers.tsx") };
  for (const i of ids) {
    const { data, view } = reactFeature(i);
    before[`feature${i}.tsx`] = `${hooks}\n${data}\n${view}`;
    after[`ledger${i}.ts`] = `${hooks}\n${data}`;
    after[`feature${i}.tsx`] = `import { type Entry${i}, useLedger${i} } from "./ledger${i}";\n\n${view}`;
  }
  return { before, after };
}

/** Commits the old version to `main` and the new one to `feature`. */
function writeRepository(directory: string, { before, after }: { before: Files; after: Files }): void {
  mkdirSync(directory, { recursive: true });
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=example", "-c", "user.email=example@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: directory, stdio: "pipe" });
  const commit = (files: Files, message: string) => {
    for (const [name, text] of Object.entries(files)) writeFileSync(join(directory, name), text);
    git("add", "-A");
    git("commit", "-q", "-m", message);
  };
  git("init", "-q", "-b", "main");
  commit(before, "Before");
  git("checkout", "-q", "-b", "feature");
  commit(after, "Add customer search and split features into data and view");
}

export function writeRepositories(directory: string, features = FEATURES): void {
  for (const name of ["axiom", "react"]) if (existsSync(join(directory, name))) throw new Error(`${join(directory, name)} already exists`);
  writeRepository(join(directory, "axiom"), largeChange(features));
  writeRepository(join(directory, "react"), largeReactChange(features));
}

if (import.meta.main) {
  if (process.argv[2] === undefined) throw new Error("usage: node tooling/docs/large-change.ts <directory>");
  writeRepositories(process.argv[2]);
}
