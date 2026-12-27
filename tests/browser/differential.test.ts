import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { Page } from "playwright";
import { directoryInput } from "../../compiler/src/index.ts";
import { open, openInput, useBrowser } from "./harness.ts";

useBrowser();
const fixtures = join(import.meta.dirname, "fixtures");

/** What a user can perceive: title, visible text, control names and control states, in order. */
const observe = (page: Page) =>
  page.evaluate(() => {
    const visible = (e: Element) => e.checkVisibility();
    return {
      title: document.title,
      controls: [...document.querySelectorAll("input, button")].filter(visible).map((e) => {
        const input = e as HTMLInputElement;
        const name = input.labels?.[0]?.textContent?.trim() || e.textContent;
        return e.tagName === "BUTTON" ? `button ${name}` : `${input.type} ${name} = ${input.type === "checkbox" ? input.checked : input.value}`;
      }),
      text: [...document.querySelectorAll("p")].filter(visible).map((p) => p.textContent),
      structure: [...document.querySelectorAll("form, ul, li")].filter(visible).map((e) => e.tagName),
    };
  });

type Action = (page: Page) => Promise<void>;

const STEPS = 100;

test(`4 x ${STEPS} random actions: the compiled board behaves like the hand-written one`, async () => void (await Promise.all([11, 22, 33, 44].map(compare))));

async function compare(initial: number): Promise<void> {
  let seed = initial;
  const compiled = await openInput(directoryInput(join(fixtures, "board.axm")));
  const native = await open(new Map([["index.html", readFileSync(join(fixtures, "board.html"), "utf8")]]));
  const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;

  for (let step = 0; step < STEPS; step++) {
    const rows = await compiled.page.getByRole("listitem").count();
    const row = rows > 0 ? random(rows) : 0;
    const inRow = (role: "button" | "checkbox", name?: string): Action => (p) => p.getByRole("listitem").nth(row).getByRole(role, name ? { name } : {}).click();
    const title = ["Write", "  Test ", "Ship", "", "   ", "<b>&amp;"][random(6)]!;
    const add: Action = async (p) => {
      await p.getByLabel("Title").fill(title);
      await p.getByRole("button", { name: "Add" }).click();
    };
    const actions: [string, Action][] = [
      [`add "${title}"`, add], [`add "${title}"`, add],
      ["reverse", (p) => p.getByRole("button", { name: "Reverse" }).click()],
      ["hide", (p) => p.getByRole("checkbox", { name: "Hide done" }).click()],
      ...(rows > 0 ? ([[`toggle ${row}`, inRow("checkbox")], [`toggle ${row}`, inRow("checkbox")], [`raise ${row}`, inRow("button", "Raise")], [`remove ${row}`, inRow("button", "Remove")]] as [string, Action][]) : []),
    ];
    const [name, action] = actions[random(actions.length)]!;
    const [actual, expected] = await Promise.all([compiled.page, native.page].map(async (p) => (await action(p), observe(p))));
    assert.deepEqual(actual, expected, `seed ${initial}, step ${step}: ${name}`);
  }
  assert.deepEqual(compiled.errors, []);
  await compiled.close();
  await native.close();
}
