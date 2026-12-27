import type { Compilation, Input } from "../compiler/src/index.ts";
import { Session, formatDiagnostic } from "../compiler/src/index.ts";

/** An in-memory program. The entry module is `app.axm`. */
export function memoryInput(files: Record<string, string>, assets: Record<string, string> = {}): Input {
  return {
    entry: "app.axm",
    readSource: (path) => (Object.hasOwn(files, path) ? files[path] : undefined),
    readAsset: (path) => (Object.hasOwn(assets, path) ? Buffer.from(assets[path]!) : undefined),
  };
}

export function compileOk(input: Input, session = new Session()): Compilation {
  const c = session.compile(input);
  if (!c.ok) throw new Error(c.diagnostics.map(formatDiagnostic).join("\n"));
  return c;
}

export const HEADER = `application T { id: "t" version: "1.0.0" axiom: "0.1" target: browser title: "T" locale: "en" network: ["self"] }\n`;

export function textFiles(c: Compilation): Record<string, string> {
  return Object.fromEntries([...c.files].map(([path, data]) => [path, Buffer.from(data as string).toString("utf8")]));
}
