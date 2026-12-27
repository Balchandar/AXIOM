import { Script } from "node:vm";
import { RUNTIME_IMPORT } from "./codegen/javascript.ts";

/** Independent check of generated output. A failure here is a compiler defect, never a user error. */
export function validateOutput(files: ReadonlyMap<string, string | Uint8Array>): string[] {
  const problems: string[] = [];
  const text = (path: string): string => {
    const f = files.get(path);
    if (typeof f !== "string") problems.push(`${path} was not generated`);
    return typeof f === "string" ? f : "";
  };
  const js = text("app.js");
  if (!js.startsWith(RUNTIME_IMPORT)) problems.push("app.js does not start with the runtime import");
  try {
    new Script(`"use strict";(async()=>{${js.slice(RUNTIME_IMPORT.length)}\n})`, { filename: "app.js" });
  } catch (e) {
    problems.push(`app.js is not valid JavaScript: ${(e as Error).message}`);
  }
  for (const [, path] of js.matchAll(/src: "\/(assets\/[^"]+)"/g)) if (!files.has(path!)) problems.push(`app.js refers to missing ${path}`);

  const css = text("app.css");
  const declared = new Set([...css.matchAll(/^ {2}(--[\w-]+):/gm)].map((m) => m[1]));
  for (const [, name] of css.matchAll(/var\((--[\w-]+)\)/g)) if (!declared.has(name)) problems.push(`app.css uses undeclared ${name}`);
  let depth = 0;
  for (const c of css) {
    if (c === "{") depth++;
    if (c === "}" && --depth < 0) break;
  }
  if (depth !== 0) problems.push("app.css has unbalanced braces");
  for (const [, name] of js.matchAll(/class: [^,}\n]*?"[^"]*?\b(x[0-9a-f]{10})\b/g)) if (!css.includes(`.${name}`)) problems.push(`app.js uses undefined class ${name}`);

  for (const [, path] of text("index.html").matchAll(/(?:src|href)="\/([^"]+)"/g)) if (!files.has(path!)) problems.push(`index.html refers to missing ${path}`);
  return problems;
}
