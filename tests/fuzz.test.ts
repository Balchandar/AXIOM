import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { Session, directoryInput } from "../compiler/src/index.ts";
import { lex } from "../compiler/src/lexer.ts";

const input = directoryInput(join(import.meta.dirname, "../examples/enterprise-console/app.axm"));
const modules = ["app.axm", "shell.axm", "directory.axm", "invite.axm"];
const iterations = Number(process.env["FUZZ_ITERATIONS"] ?? 1500);

/**
 * Applies token-level damage to a valid program. The compiler must answer every input with
 * diagnostics or a build: an exception is a defect, including one from its own output validation.
 */
test(`${iterations} damaged programs are rejected or compiled, never crash`, () => {
  let seed = Number(process.env["FUZZ_SEED"] ?? 1);
  const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  const session = new Session();
  let accepted = 0;
  for (let i = 0; i < iterations; i++) {
    const path = modules[random(modules.length)]!;
    let text = input.readSource(path)!;
    for (let edits = 1 + random(2); edits > 0; edits--) {
      let tokens;
      try {
        tokens = lex(text);
      } catch {
        break;
      }
      const a = tokens[random(tokens.length)]!;
      const b = tokens[random(tokens.length)]!;
      const replacement = [" ", b.text, `${a.text} ${a.text}`, `${a.text} ${b.text}`][random(4)]!;
      text = text.slice(0, a.start) + replacement + text.slice(a.end);
    }
    try {
      const c = session.compile({ ...input, readSource: (p) => (p === path ? text : input.readSource(p)) });
      assert.equal(c.ok, c.files.size > 0);
      if (c.ok) accepted++;
      for (const d of c.diagnostics) assert.ok(d.start.offset <= d.end.offset && d.message !== "");
    } catch (e) {
      throw new Error(`iteration ${i}, ${path}: ${(e as Error).stack}\n${text}`);
    }
  }
  assert.ok(accepted > 0, "some damage leaves the program valid");
});
