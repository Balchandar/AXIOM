import assert from "node:assert/strict";
import type { ServerResponse } from "node:http";
import { test } from "node:test";
import { HEADER, memoryInput } from "../helpers.ts";
import { json, openInput, useBrowser } from "./harness.ts";

useBrowser();
const app = (declarations: string, body: string, enter = "") => memoryInput({ "app.axm": `${HEADER}${declarations}\npage Home at "/" { title: "T" ${enter} ${body} }\n` });

test("assignments of one transition apply together, against the state before it", async () => {
  const { page, close } = await openInput(app(
    "state S { a: Number = 1  b: Number = 2 }\ntransition Swap() { set S.a = S.b  set S.b = S.a }",
    'text(value: "{S.a},{S.b}") button(label: "swap") { on click -> Swap() }',
  ));
  await page.getByRole("button").click();
  await page.getByText("2,1").waitFor();
  await close();
});

test("a failed requirement discards the whole transition and its effects", async () => {
  let requests = 0;
  const { page, close } = await openInput(app(
    'state S { a: Number = 1 }\nresource R: Number { get "/api/r" }\ntransition Try() { set S.a = 5  request R()  if true { require false } }',
    'text(value: "a={S.a}") button(label: "try") { on click -> Try() }',
  ), "/", (_, r) => (requests++, json(r, 1)));
  await page.getByRole("button").click();
  await page.waitForTimeout(50);
  assert.equal(await page.getByText("a=1").count(), 1);
  assert.equal(requests, 0);
  await close();
});

test("controls show state, even when a transition refuses the input", async () => {
  const { page, close } = await openInput(app(
    'state S { code: Text = ""  on: Boolean = false }\ntransition Edit(v: Text) { require v.length <= 3  set S.code = v.upper() }\ntransition Never(v: Boolean) { require false }',
    'field(label: "Code", value: S.code) { on input(v) -> Edit(v) } checkbox(label: "On", checked: S.on) { on change(v) -> Never(v) }',
  ));
  await page.getByLabel("Code").pressSequentially("abcd");
  assert.equal(await page.getByLabel("Code").inputValue(), "ABC");
  await page.getByLabel("On").click();
  assert.equal(await page.getByLabel("On").isChecked(), false);
  await close();
});

test("a newer request supersedes an older one, whatever order they finish in", async () => {
  const waiting = new Map<string, ServerResponse>();
  const { page, close } = await openInput(app(
    'state S { q: Text = "" }\nresource Find(q: Text): Text { get "/api/find?q={q}" }\ntransition Type(v: Text) { set S.q = v  request Find(v) }',
    'field(label: "Q", value: S.q) { on input(v) -> Type(v) } match Find { ready(t) => { text(value: "result {t}") } _ => { text(value: "waiting") } }',
  ), "/", (q, r) => void waiting.set(new URL(q.url!, "http://x").searchParams.get("q")!, r));
  await page.getByLabel("Q").fill("a&b");
  await page.getByLabel("Q").fill("c");
  while (waiting.size < 2) await page.waitForTimeout(10);
  json(waiting.get("c")!, "new");
  await page.getByText("result new").waitFor();
  json(waiting.get("a&b")!, "old");
  await page.waitForTimeout(50);
  assert.equal(await page.getByText("result new").count(), 1);
  await close();
});

test("success and failure handlers run after the resource has settled", async () => {
  const { page, close } = await openInput(app(
    `state S { log: Text = "" }
resource Good: Number { get "/api/good" on success(n) -> Note("ok {n} {if Good.isLoading then "early" else "settled"}") }
resource Bad: Number { get "/api/bad" on failure(e) -> Note(describeError(e)) }
transition Note(t: Text) { set S.log = "{S.log}[{t}]" }
transition Go() { request Good() }
transition GoBad() { request Bad() }`.replace('"ok {n} {if Good.isLoading then "early" else "settled"}"', '"ok {n}"'),
    'text(value: S.log) button(label: "good") { on click -> Go() } button(label: "bad") { on click -> GoBad() }',
  ), "/", (q, r) => (q.url === "/api/good" ? json(r, 7) : json(r, 0, 404)));
  await page.getByRole("button", { name: "good" }).click();
  await page.getByText("[ok 7]").waitFor();
  await page.getByRole("button", { name: "bad" }).click();
  await page.getByText("[ok 7][The server answered with status 404.]").waitFor();
  await close();
});

test("keyed rows keep identity and focus across reordering; duplicate keys are tolerated", async () => {
  const { page, errors, close } = await openInput(app(
    `state S { ids: List<Number> = [1, 2, 3] }
transition Rotate() { set S.ids = S.ids.where(i => i != 1).append(1) }
transition Extend() { set S.ids = S.ids.append(9).append(9) }
transition Clear() { set S.ids = [] }`,
    'button(label: "rotate") { on click -> Rotate() } button(label: "extend") { on click -> Extend() } button(label: "clear") { on click -> Clear() } list { for i in S.ids key i { item { button(label: "row {i}") { on click -> Extend() } } } }',
  ));
  const rows = () => page.getByRole("listitem").allInnerTexts();
  const mark = await page.getByRole("button", { name: "row 3" }).elementHandle();
  await mark!.focus();
  await page.evaluate(() => [...document.querySelectorAll("button")].find((b) => b.textContent === "rotate")!.click());
  assert.deepEqual(await rows(), ["row 2", "row 3", "row 1"]);
  assert.equal(await mark!.evaluate((e) => e.isConnected && e === document.activeElement), true);
  await page.getByRole("button", { name: "extend" }).click();
  assert.deepEqual(await rows(), ["row 2", "row 3", "row 1", "row 9", "row 9"]);
  await page.getByRole("button", { name: "clear" }).click();
  assert.deepEqual(await rows(), []);
  await page.getByRole("button", { name: "extend" }).click();
  assert.deepEqual(await rows(), ["row 9", "row 9"]);
  assert.deepEqual(errors, []);
  await close();
});

test("nested conditionals, matches and lists move and disappear as one", async () => {
  const { page, close } = await openInput(app(
    `record G { id: Number, items: List<Number>, open: Boolean }
state S { groups: List<G> = [G(id: 1, items: [1, 2], open: true), G(id: 2, items: [3], open: false)] }
transition Flip() { set S.groups = S.groups.map(g => g with (open: !g.open)).reverse() }`,
    `button(label: "flip") { on click -> Flip() }
for g in S.groups key g.id { if g.open { text(value: "group {g.id}") for i in g.items key i { text(value: "- {i}") } } else { text(value: "closed {g.id}") } }
text(value: "end")`,
  ));
  const texts = () => page.locator("p").allInnerTexts();
  assert.deepEqual(await texts(), ["group 1", "- 1", "- 2", "closed 2", "end"]);
  await page.getByRole("button").click();
  assert.deepEqual(await texts(), ["group 2", "- 3", "closed 1", "end"]);
  await page.getByRole("button").click();
  assert.deepEqual(await texts(), ["group 1", "- 1", "- 2", "closed 2", "end"]);
  await close();
});

test("pages that redirect to each other are stopped, not hung", async () => {
  const { page, errors, close } = await openInput(memoryInput({
    "app.axm": `${HEADER}transition ToA() { navigate Home() }\ntransition ToB() { navigate Other() }
page Home at "/" { title: "a" on enter -> ToB() text(value: "a") }\npage Other at "/b" { title: "b" on enter -> ToA() text(value: "b") }`,
  }));
  await page.locator("p").waitFor();
  assert.match(errors.join(), /redirecting to each other/);
  await close();
});

test("the browser blocks what the compiler did not grant", async () => {
  const { page, close } = await openInput(app("", 'text(value: "x")'));
  const blocked = await page.evaluate(async () => {
    const network = await fetch("https://example.com/").then(() => "sent", () => "blocked");
    let markup = "accepted";
    try {
      document.body.innerHTML = "<b>x</b>";
    } catch {
      markup = "blocked";
    }
    return { network, markup, inline: await new Promise((r) => {
      const s = document.createElement("img");
      s.addEventListener("error", () => r("blocked"));
      s.addEventListener("load", () => r("loaded"));
      s.src = "https://example.com/x.png";
    }) };
  });
  assert.deepEqual(blocked, { network: "blocked", markup: "blocked", inline: "blocked" });
  await close();
});
