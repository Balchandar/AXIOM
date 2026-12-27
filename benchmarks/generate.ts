import type { Input } from "../compiler/src/index.ts";

/** A synthetic application of `n` features, each a module with a record, state, transitions, a component and a page. */
export function generated(n: number, change = ""): { input: Input; bytes: number; lines: number } {
  const files: Record<string, string> = {};
  const ids = Array.from({ length: n }, (_, i) => i);
  files["app.axm"] = `${ids.map((i) => `import { Feature${i} } from "./feature${i}.axm"`).join("\n")}
application Generated { id: "bench.generated" version: "1.0.0" axiom: "0.1" target: browser title: "Generated" locale: "en" network: ["self"] }
design { color ink = #111111 color paper = #FFFFFF color line = #CCCCCC space unit = 4px size body = 1rem breakpoint narrow = 700px }
page Home at "/" { title: "Home" list { ${ids.map((i) => `item { link(label: "Feature ${i}", to: Feature${i}()) }`).join(" ")} } }
`;
  for (const i of ids) {
    files[`feature${i}.axm`] = `import { Home } from "./app.axm"

record Entry${i} { id: Number, name: Text, amount: Number, note: Optional<Text> }

state Ledger${i} {
  entries: List<Entry${i}> = []
  query: Text = ""
  selected: Optional<Number> = none
  derive visible: List<Entry${i}> = Ledger${i}.entries.where(e => e.name.lower().contains(Ledger${i}.query.lower())).sortBy(e => e.name)
  derive total: Number = Ledger${i}.visible.sum(e => e.amount)
}

resource Entries${i}: List<Entry${i}> {
  get "/api/entries/${i}"
  on success(entries) -> Loaded${i}(entries)
}

transition Load${i}() { request Entries${i}() }
transition Loaded${i}(entries: List<Entry${i}>) { set Ledger${i}.entries = entries }
transition Query${i}(text: Text) { set Ledger${i}.query = text }
transition Select${i}(id: Number) {
  if Ledger${i}.selected == some(id) { set Ledger${i}.selected = none } else { set Ledger${i}.selected = some(id) }
}

component Row${i}(entry: Entry${i}, selected: Boolean) {
  tableRow {
    style { color: color.ink }
    style when selected { background: color.line }
    tableCell { text(value: entry.name) }
    tableCell { text(value: "{entry.amount.fixed(2)}") }
    tableCell { text(value: entry.note.or("-")) }
    tableCell { button(label: "Select") { on click -> Select${i}(entry.id) } }
  }
}

page Feature${i} at "/feature/${i}" {
  title: "Feature ${i}"
  on enter -> Load${i}()
  column {
    style { padding: space.unit * 4, gap: space.unit * 2, background: color.paper, fontSize: size.body }
    style below narrow { padding: space.unit }
    link(label: "Home", to: Home())
    heading(text: "Feature ${i}${i === 0 ? change : ""}", level: 1)
    field(label: "Search", value: Ledger${i}.query, kind: "search") { on input(text) -> Query${i}(text) }
    match Entries${i} {
      ready(_) => {
        text(value: "Total {Ledger${i}.total}")
        table(caption: "Entries") { for entry in Ledger${i}.visible key entry.id { Row${i}(entry: entry, selected: Ledger${i}.selected == some(entry.id)) } }
      }
      failed(error) => { notice(text: describeError(error), tone: "alert") }
      _ => { text(value: "Loading") }
    }
  }
}
`;
  }
  const text = Object.values(files).join("");
  return { input: { entry: "app.axm", readSource: (p) => files[p], readAsset: () => undefined }, bytes: Buffer.byteLength(text), lines: text.split("\n").length };
}
