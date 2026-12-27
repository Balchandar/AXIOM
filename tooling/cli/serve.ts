import { readFileSync } from "node:fs";
import { type Server, createServer } from "node:http";
import { extname } from "node:path";
import { type Compilation, type Input, type Session, formatDiagnostic } from "../../compiler/src/index.ts";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".json": "application/json",
  ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".avif": "image/avif",
};

/** `"METHOD /path"` -> canned response. Lets an example run without a backend. */
type Mocks = Record<string, { status?: number; delay?: number; body?: unknown }>;

/** Development server: unknown paths fall back to the document, as a production host must also do. */
export function serve(session: Session, input: Input, port: number, mockFile?: string): Server {
  const mocks = mockFile === undefined ? {} : (JSON.parse(readFileSync(mockFile, "utf8")) as Mocks);
  let build: Compilation = session.compile(input);
  const server = createServer((request, response) => {
    const send = (status: number, type: string, body: string | Uint8Array) => {
      response.writeHead(status, { "content-type": type, "cache-control": "no-store" });
      response.end(body);
    };
    const path = new URL(request.url ?? "/", "http://localhost").pathname;
    const key = `${request.method} ${path}`;
    if (Object.hasOwn(mocks, key)) {
      const mock = mocks[key]!;
      request.resume();
      setTimeout(() => send(mock.status ?? 200, TYPES[".json"]!, JSON.stringify(mock.body ?? null)), mock.delay ?? 0);
      return;
    }
    if (request.method !== "GET" || path.startsWith("/api/")) return send(404, "text/plain", "not found");
    const file = path.slice(1);
    if (build.ok && file !== "" && build.files.has(file)) return send(200, TYPES[extname(file)] ?? "application/octet-stream", build.files.get(file)!);
    build = session.compile(input);
    if (!build.ok) return send(500, "text/plain; charset=utf-8", `${build.diagnostics.map(formatDiagnostic).join("\n")}\n`);
    send(200, TYPES[".html"]!, build.files.get("index.html")!);
  });
  // Loopback only: this server is unauthenticated and shows source in diagnostics.
  server.listen(port, "127.0.0.1", () => process.stdout.write(`http://localhost:${port}/\n`));
  return server;
}
