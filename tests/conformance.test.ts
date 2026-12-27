import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { Session, formatDiagnostic } from "../compiler/src/index.ts";
import { memoryInput } from "./helpers.ts";

const directory = join(import.meta.dirname, "../conformance");
const preamble = readFileSync(join(directory, "preamble.axm"), "utf8");
const covered = new Set<string>();

for (const file of readdirSync(directory).filter((f) => f.endsWith(".axm") && f !== "preamble.axm")) {
  const text = readFileSync(join(directory, file), "utf8");
  for (const chunk of text.split(/^\/\/! /m).slice(1)) {
    const newline = chunk.indexOf("\n");
    const header = chunk.slice(0, newline);
    const source = chunk.slice(newline + 1);
    const [expected, place] = header.split(" ") as [string, string];
    test(`${file}: ${header}`, () => {
      const program = header.includes("[standalone]") ? source : source + preamble;
      const { diagnostics } = new Session().compile(memoryInput({ "app.axm": program }));
      const shown = diagnostics.map(formatDiagnostic).join("\n");
      if (expected === "ok") {
        // Cases show a construct in isolation, so unused declarations are expected.
        assert.deepEqual(diagnostics.filter((d) => d.code !== "AXM6001"), [], shown);
        return;
      }
      covered.add(expected);
      const relevant = diagnostics.filter((d) => d.code !== "AXM6001" || expected === "AXM6001");
      const first = relevant[0];
      assert.ok(first, "the program was accepted");
      assert.equal(`${first.code} ${first.start.line}:${first.start.column}`, `${expected} ${place}`, shown);
    });
  }
}

test("every diagnostic of the compiler is documented and has a conformance case", () => {
  const sources = ["lexer", "parser", "checker", "session"].map((f) => readFileSync(join(directory, `../compiler/src/${f}.ts`), "utf8")).join("");
  const codes = new Set(sources.match(/AXM\d{4}/g));
  const specification = readFileSync(join(directory, "../specification/AXIOM-LANGUAGE-SPEC.md"), "utf8");
  // Import visibility needs two modules; tests/compiler.test.ts covers these.
  const elsewhere = new Set(["AXM2002", "AXM2022"]);
  assert.deepEqual([...codes].filter((c) => !covered.has(c) && !elsewhere.has(c)), []);
  assert.deepEqual([...codes].filter((c) => !specification.includes(c)), []);
});
