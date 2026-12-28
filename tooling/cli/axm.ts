#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";
import {
  COMPILER_VERSION, type Compilation, type EditRequest, type GraphNode, Session, affectedBy, applyEdit, dependents, diffGraphs, directoryInput, formatDiagnostic, nodeChanges, nodeFacts, sha256, writeOutput,
} from "../../compiler/src/index.ts";
import { listFiles } from "../../compiler/src/files.ts";
import { versionInput } from "./git.ts";
import { serve } from "./serve.ts";

const USAGE = `axm ${COMPILER_VERSION} - the AXIOM compiler

  axm check   <app.axm>                     report diagnostics
  axm build   <app.axm> [--out dist]        compile to HTML, CSS and JavaScript
  axm verify  <app.axm> [--out dist]        check that an existing build matches its source
  axm dev     <app.axm> [--port 4173] [--mock responses.json]
                                            serve, recompiling on each page load
  axm graph   <app.axm>                     print the semantic graph as JSON
  axm inspect <app.axm> [address]           print a node, its content and its relations as JSON
  axm impact  <app.axm> <address>           print what depends on a node
  axm diff    <old> <new>                   print what changed in meaning between two versions;
                                            a version is a file, or a Git path such as main:app.axm
  axm edit    <app.axm> <request.json|-> [--write]
                                            validate a structured edit; apply it with --write

  --json      machine-readable output for check, build and diff
`;

class UsageError extends Error {}

function main(argv: string[]): number {
  const { values, positionals } = parseArgs({
    args: argv, allowPositionals: true,
    options: { out: { type: "string", default: "dist" }, port: { type: "string", default: "4173" }, mock: { type: "string" }, json: { type: "boolean" }, write: { type: "boolean" }, help: { type: "boolean", short: "h" } },
  });
  const [command, file, argument] = positionals;
  if (values.help || command === undefined) {
    process.stdout.write(USAGE);
    return 0;
  }
  if (file === undefined) throw new UsageError(`axm ${command} needs a source file`);
  const session = new Session();
  const input = directoryInput(file);
  const print = (value: unknown) => process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
  /** Diagnostics go to stderr, so stdout stays parseable. */
  const report = (c: Compilation) => {
    for (const d of c.diagnostics) process.stderr.write(`${formatDiagnostic(d)}\n`);
  };
  const compiled = (): Compilation | undefined => {
    const c = session.compile(input);
    report(c);
    return c.ok ? c : undefined;
  };

  switch (command) {
    case "check": {
      const c = session.compile(input);
      if (values.json) print({ ok: c.ok, diagnostics: c.diagnostics });
      else report(c);
      return c.ok ? 0 : 1;
    }
    case "build": {
      const c = session.compile(input);
      const written = c.ok ? writeOutput(values.out, c.files) : [];
      if (values.json) print({ ok: c.ok, diagnostics: c.diagnostics, buildId: c.manifest?.buildId, written });
      else {
        report(c);
        if (c.ok) process.stdout.write(`${c.manifest!.buildId}\n${written.length} of ${c.files.size} files written to ${values.out}\n`);
      }
      return c.ok ? 0 : 1;
    }
    case "verify": {
      const c = compiled();
      if (!c) return 1;
      const problems: string[] = [];
      const present = new Set(listFiles(values.out));
      for (const [path, data] of c.files) {
        if (!present.has(path)) problems.push(`missing: ${path}`);
        else if (sha256(readFileSync(join(values.out, path))) !== sha256(data)) problems.push(`differs: ${path}`);
      }
      for (const path of present) if (!c.files.has(path)) problems.push(`unexpected: ${path}`);
      process.stdout.write(problems.length > 0 ? `${problems.join("\n")}\n` : `verified ${c.manifest!.buildId}\n`);
      return problems.length > 0 ? 1 : 0;
    }
    case "graph": {
      const c = compiled();
      if (c) print(c.graph);
      return c ? 0 : 1;
    }
    case "inspect": {
      const c = compiled();
      if (!c) return 1;
      const { nodes, edges, hash } = c.graph!;
      if (argument === undefined) {
        print({ hash, nodes: nodes.filter((n) => n.parent === undefined).map((n) => ({ address: n.address, props: n.props })) });
        return 0;
      }
      const node = nodes.find((n) => n.address === argument);
      if (!node) throw new UsageError(`no node at '${argument}'`);
      print({
        hash, node,
        children: nodes.filter((n) => n.parent === argument || n.parent?.startsWith(`${argument}/`)).sort((a, b) => (a.order ?? 0) - (b.order ?? 0)).map((n) => n.address),
        uses: edges.filter((e) => e.from === argument).map(({ kind, to }) => ({ kind, to })),
        usedBy: edges.filter((e) => e.to === argument).map(({ kind, from }) => ({ kind, from })),
      });
      return 0;
    }
    case "impact": {
      if (argument === undefined) throw new UsageError("axm impact needs an address");
      const c = compiled();
      if (!c) return 1;
      if (!c.graph!.nodes.some((n) => n.address === argument)) throw new UsageError(`no node at '${argument}'`);
      print({ target: argument, dependents: dependents(c.graph!, argument) });
      return 0;
    }
    case "diff": {
      if (argument === undefined) throw new UsageError("axm diff needs two versions");
      const [before, after] = [file, argument].map((name) => new Session().compile(versionInput(name))) as [Compilation, Compilation];
      report(before);
      report(after);
      if (!before.ok || !after.ok) return 1;
      const diff = diffGraphs(before.graph!, after.graph!);
      const affected = affectedBy(before.graph!, after.graph!, diff);
      if (values.json) {
        print({ ...diff, affected });
        return 0;
      }
      const [old, now] = [before, after].map((c) => new Map(c.graph!.nodes.map((n) => [n.address, n]))) as [Map<string, GraphNode>, Map<string, GraphNode>];
      const out = [`${diff.added.length} added, ${diff.removed.length} removed, ${diff.changed.length} changed, ${affected.length} affected`];
      const whole = (sign: string, node: GraphNode) => out.push(`${sign} ${node.address}`, ...[...nodeFacts(node)].map(([name, value]) => `${sign}     ${name}: ${value}`));
      for (const a of diff.added) whole("+", now.get(a)!);
      for (const a of diff.removed) whole("-", old.get(a)!);
      for (const a of diff.changed) {
        out.push(`~ ${a}`);
        for (const { name, from, to } of nodeChanges(old.get(a)!, now.get(a)!)) {
          if (from !== undefined) out.push(`-     ${name}: ${from}`);
          if (to !== undefined) out.push(`+     ${name}: ${to}`);
        }
      }
      for (const a of affected) out.push(`? ${a}`);
      process.stdout.write(`${out.join("\n")}\n`);
      return 0;
    }
    case "edit": {
      if (argument === undefined) throw new UsageError("axm edit needs a request file, or - for stdin");
      const request = JSON.parse(readFileSync(argument === "-" ? 0 : argument, "utf8")) as EditRequest;
      if (typeof request.base !== "string" || !Array.isArray(request.changes)) throw new UsageError("an edit request is { base, changes }");
      const { compilation: _, sources, ...result } = applyEdit(session, input, request);
      const write = result.ok && values.write === true;
      if (write) for (const [path, text] of sources) writeFileSync(join(dirname(file), path), text);
      print({ ...result, modules: [...sources.keys()], written: write });
      return result.ok ? 0 : 1;
    }
    case "dev":
      serve(session, input, Number(values.port), values.mock);
      return 0;
    default:
      throw new UsageError(`unknown command '${command}'`);
  }
}

// A reader such as `head` may close the pipe early. That is not an error.
process.stdout.on("error", (e: NodeJS.ErrnoException) => {
  if (e.code !== "EPIPE") throw e;
  process.exit();
});

try {
  process.exitCode = main(process.argv.slice(2));
} catch (e) {
  process.stderr.write(`axm: ${(e as Error).message}\n`);
  if (e instanceof UsageError) process.stderr.write("run 'axm --help' for usage\n");
  process.exitCode = 2;
}
