import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { test } from "node:test";
import { directoryInput } from "../../compiler/src/index.ts";
import { type Api, json, openInput, useBrowser } from "./harness.ts";

useBrowser();
const input = directoryInput(join(import.meta.dirname, "../../examples/enterprise-console/app.axm"));
const USERS = [
  { id: 1, name: "Mira Okafor", email: "mira@example.com", role: "Admin" },
  { id: 2, name: "Tomas Lind", email: "tomas@example.com", role: "Member", manager: "Mira Okafor", ignored: { extra: 1 } },
];
const users: Api = (_, r) => json(r, USERS);

test("loads, shows derived values, filters and selects", async () => {
  let respond = () => {};
  const { page, errors, close } = await openInput(input, "/", (_, r) => void (respond = () => json(r, USERS)));
  await page.getByRole("status").getByText("Loading users…").waitFor();
  respond();
  await page.getByRole("row", { name: /mira@/ }).waitFor();
  assert.equal(await page.title(), "Dashboard - Enterprise Console");
  assert.equal(await page.getByText("Administrators").locator("..").innerText(), "Administrators\n\n1");

  await page.getByLabel("Search by name").fill("tom");
  assert.equal(await page.getByRole("row").count(), 2); // heading and one match
  await page.getByLabel("Search by name").fill("zzz");
  await page.getByText("No users match.").waitFor();
  await page.getByLabel("Search by name").fill("");
  await page.getByLabel("Role").selectOption("Administrator");
  assert.deepEqual(await page.getByRole("link", { name: /Lind|Okafor/ }).allInnerTexts(), ["Mira Okafor"]);
  await page.getByLabel("Role").selectOption("Any role");

  const row = page.getByRole("row", { name: /Tomas/ });
  await row.getByRole("button").click();
  assert.equal(await row.getByRole("button").innerText(), "Deselect");
  assert.equal(await row.evaluate((r) => getComputedStyle(r).backgroundColor), "rgb(219, 234, 254)");
  assert.deepEqual(errors, []);
  await close();
});

test("a failed request is shown and can be retried", async () => {
  let attempts = 0;
  const { page, close } = await openInput(input, "/", (q, r) => (++attempts === 1 ? json(r, {}, 503) : users(q, r)));
  await page.getByRole("alert").getByText("The server answered with status 503.").waitFor();
  await page.getByRole("button", { name: "Try again" }).click();
  await page.getByRole("row", { name: /mira@/ }).waitFor();
  assert.equal(attempts, 2);
  await close();
});

test("a response of the wrong shape never reaches state", async () => {
  const cases: [unknown, string][] = [
    [[{ ...USERS[0], id: "1" }], "response[0].id"], [[{ ...USERS[0], role: "Root" }], "response[0].role"], [[{ id: 1 }], "response[0].name"],
    [{ users: [] }, "response"], [null, "response"], [[{ ...USERS[0], role: "toString" }], "response[0].role"],
  ];
  for (const [body, path] of cases) {
    const { page, close } = await openInput(input, "/", (_, r) => json(r, body));
    await page.getByText(`unexpected shape at ${path}.`).waitFor();
    await close();
  }
  const { page, close } = await openInput(input, "/", (_, r) => r.end("<html>"));
  await page.getByText("unexpected shape at response.").waitFor();
  await close();
});

test("an unreachable server is reported as such", async () => {
  const { page, close } = await openInput(input, "/", (q) => q.socket.destroy());
  await page.getByText("The server could not be reached.").waitFor();
  await close();
});

test("form: validation, POST body, success and navigation", async () => {
  const bodies: unknown[] = [];
  const { page, url, errors, close } = await openInput(input, "/invite", (q, r) => {
    if (q.method === "GET") return json(r, USERS);
    let text = "";
    q.on("data", (d) => (text += d)).on("end", () => {
      bodies.push(JSON.parse(text));
      json(r, { id: 9, name: "Jun Park", email: "jun@example.com", role: "Viewer" }, 201);
    });
  });
  const name = page.getByLabel("Name");
  assert.equal(await name.getAttribute("aria-invalid"), null);
  await page.getByRole("button", { name: "Send invitation" }).click();
  assert.equal(await name.getAttribute("aria-invalid"), "true");
  const description = await name.getAttribute("aria-describedby");
  assert.equal(await page.locator(`#${description}`).innerText(), "Enter a name.");
  assert.deepEqual(bodies, []);

  await name.fill("  Jun Park ");
  await page.getByLabel("Email").fill("jun@example.com");
  await page.getByLabel("Role").selectOption("Viewer");
  await page.getByRole("checkbox").check();
  await page.getByLabel("Email").press("Enter");
  await page.waitForURL(`${url}/`);
  assert.deepEqual(bodies, [{ name: "Jun Park", email: "jun@example.com", role: "Viewer" }]);
  await page.getByRole("link", { name: "Invite a user" }).click();
  assert.equal(await name.inputValue(), "");
  assert.deepEqual(errors, []);
  await close();
});

test("routing: deep links, parameters, history, focus and unknown paths", async () => {
  const { page, url, close } = await openInput(input, "/", users);
  await page.getByRole("link", { name: "Tomas Lind" }).click();
  await page.waitForURL(`${url}/users/2`);
  assert.equal(await page.title(), "User 2 - Enterprise Console");
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), "User 2");
  await page.goBack();
  await page.getByRole("row", { name: /mira@/ }).waitFor();
  await page.goForward();
  await page.getByRole("heading", { name: "User 2" }).waitFor();
  await page.goto(`${url}/users/a%2Fb%20c`);
  await page.getByRole("heading", { name: "User a/b c" }).waitFor();
  await page.goto(`${url}/nowhere`);
  await page.getByRole("heading", { name: "Page not found" }).waitFor();
  await page.goto(`${url}/users/%E0%A4%A`);
  await page.getByRole("heading", { name: "Page not found" }).waitFor();
  await close();
});

test("text from the network is never interpreted as markup", async () => {
  const name = '<img src=x onerror="document.title=1">';
  const { page, close } = await openInput(input, "/", (_, r) => json(r, [{ ...USERS[0], name }]));
  await page.getByRole("link", { name }).waitFor();
  assert.equal(await page.locator("table img").count(), 0);
  await close();
});

test("no axe violations on any page, wide or narrow", async () => {
  const axe = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
  for (const width of [1200, 390]) {
    for (const path of ["/", "/invite", "/users/1", "/nowhere"]) {
      const { page, close } = await openInput(input, path, users);
      await page.setViewportSize({ width, height: 800 });
      if (path === "/") await page.getByRole("row", { name: /mira@/ }).waitFor();
      if (path === "/invite") await page.getByRole("button", { name: "Send" }).click();
      await page.evaluate(axe);
      const violations = await page.evaluate(async () => {
        const { violations } = await (globalThis as any).axe.run();
        return violations.map((v: any) => `${v.id}: ${v.nodes.map((n: any) => n.html).join(" ")}`);
      });
      assert.deepEqual(violations, [], `${path} at ${width}px`);
      await close();
    }
  }
});
