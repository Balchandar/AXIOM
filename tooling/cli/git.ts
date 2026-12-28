import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { posix } from "node:path";
import { type Input, directoryInput } from "../../compiler/src/index.ts";

const git = (args: string[], input?: string): Buffer =>
  execFileSync("git", args, { ...(input !== undefined && { input }), maxBuffer: 1 << 30, stdio: ["pipe", "pipe", "pipe"] });

/** A program on disk, or in a Git commit when written as Git writes it: `main:web/app.axm`. */
export function versionInput(name: string): Input {
  const match = /^([^:]+):(.+)$/.exec(name);
  return !match || existsSync(name) ? directoryInput(name) : commitInput(match[1]!, match[2]!);
}

function commitInput(revision: string, path: string): Input {
  let commit: string;
  try {
    commit = git(["rev-parse", "--verify", "--quiet", "--end-of-options", `${revision}^{commit}`]).toString().trim();
  } catch {
    throw new Error(`'${revision}' is not a commit in this Git repository`);
  }
  // As in Git, a path starts at the repository root unless it begins with "./" or "../".
  const prefix = /^\.\.?\//.test(path) ? git(["rev-parse", "--show-prefix"]).toString().trim() : "";
  const entry = posix.normalize(posix.join(prefix, path));
  const root = posix.dirname(entry);

  // "100644 blob <id>\t<path>". Symbolic links (120000) are left out, so they cannot reach outside the root.
  const blobs = new Map<string, string>();
  for (const line of git(["ls-tree", "-r", "-z", "--full-tree", commit]).toString().split("\0")) {
    const [, id, file] = /^100\d+ blob (\w+)\t([^]+)$/.exec(line) ?? [];
    if (id === undefined || file === undefined) continue;
    const relative = posix.relative(root, file);
    if (!relative.startsWith("../")) blobs.set(relative, id);
  }

  // One process for all modules: each reply is "<id> blob <size>\n<bytes>\n".
  const sources = new Map<string, string>();
  const modules = [...blobs].filter(([file]) => file.endsWith(".axm"));
  const reply = modules.length === 0 ? Buffer.alloc(0) : git(["cat-file", "--batch"], modules.map(([, id]) => `${id}\n`).join(""));
  let at = 0;
  for (const [file] of modules) {
    const end = reply.indexOf(10, at);
    const size = Number(reply.subarray(at, end).toString().split(" ")[2]);
    sources.set(file, reply.subarray(end + 1, end + 1 + size).toString("utf8"));
    at = end + 1 + size + 1;
  }
  return {
    entry: posix.basename(entry),
    readSource: (file) => sources.get(file),
    readAsset: (file) => {
      const id = blobs.get(`assets/${file}`);
      return id === undefined ? undefined : git(["cat-file", "blob", id]);
    },
  };
}
