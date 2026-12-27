import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import type { Input } from "./session.ts";

/** Reads modules from the entry file's directory and assets from its `assets` subdirectory. */
export function directoryInput(entryFile: string): Input {
  const root = dirname(resolve(entryFile));
  const read = (path: string): Buffer | undefined => {
    const file = join(root, path);
    if (!existsSync(file) || !statSync(file).isFile()) return undefined;
    // A symbolic link must not smuggle in a file from outside the source root.
    if (!realpathSync(file).startsWith(realpathSync(root) + sep)) return undefined;
    return readFileSync(file);
  };
  return {
    entry: basename(entryFile),
    readSource: (path) => read(path)?.toString("utf8"),
    readAsset: (path) => read(join("assets", path)),
  };
}

/** Makes `directory` hold exactly `files`, touching only what differs. Refuses to clear a directory it did not create. */
export function writeOutput(directory: string, files: ReadonlyMap<string, string | Uint8Array>): string[] {
  const existing = existsSync(directory) ? listFiles(directory) : [];
  if (existing.length > 0 && !existing.includes("manifest.json")) {
    throw new Error(`${directory} is not empty and was not produced by axm; choose another output directory`);
  }
  for (const path of existing) if (!files.has(path)) rmSync(join(directory, path));
  const written: string[] = [];
  for (const [path, data] of files) {
    const file = join(directory, path);
    const bytes = Buffer.from(data as string);
    if (existsSync(file) && readFileSync(file).equals(bytes)) continue;
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, bytes);
    written.push(path);
  }
  return written;
}

export function listFiles(directory: string): string[] {
  return readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => relative(directory, join(e.parentPath, e.name)).split(sep).join("/"))
    .sort();
}
