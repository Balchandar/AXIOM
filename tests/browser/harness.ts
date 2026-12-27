import { type IncomingMessage, type ServerResponse, createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before } from "node:test";
import { type Browser, type Page, chromium } from "playwright";
import type { Input } from "../../compiler/src/index.ts";
import { compileOk } from "../helpers.ts";

const TYPES: Record<string, string> = { html: "text/html", css: "text/css", js: "text/javascript", json: "application/json", svg: "image/svg+xml" };

let browser: Browser;
/** Cleanups of apps still open, so a failed test cannot keep the process alive. */
const closers = new Set<() => Promise<void>>();
/** Launches one browser for the calling test file. */
export function useBrowser(): void {
  before(async () => void (browser = await chromium.launch()));
  after(async () => {
    for (const close of closers) await close();
    await browser.close();
  });
}

export type Api = (request: IncomingMessage, response: ServerResponse) => void;

export interface App {
  page: Page;
  url: string;
  /** Console errors, page errors and policy violations. */
  errors: string[];
  close(): Promise<void>;
}

/** Serves files as a static host with a document fallback would, and opens them in a fresh context. */
export async function open(files: ReadonlyMap<string, string | Uint8Array>, path = "/", api: Api = (_, r) => r.writeHead(404).end()): Promise<App> {
  const server = createServer((request, response) => {
    const name = new URL(request.url!, "http://x").pathname.slice(1);
    if (name.startsWith("api/")) return api(request, response);
    const found = files.has(name) ? name : "index.html";
    response.writeHead(200, { "content-type": TYPES[found.split(".").at(-1)!] ?? "application/octet-stream" }).end(files.get(found));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const context = await browser.newContext();
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  const errors: string[] = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(e.message));
  const close = async () => {
    closers.delete(close);
    await context.close();
    server.closeAllConnections();
    server.close();
  };
  closers.add(close);
  await page.goto(url + path);
  return { page, url, errors, close };
}

export const openInput = (input: Input, path?: string, api?: Api): Promise<App> => open(compileOk(input).files, path, api);

export const json = (response: ServerResponse, body: unknown, status = 200): void => void response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
