# Compiler architecture

About 3,900 lines of TypeScript in `compiler/src`, with no runtime dependencies. Node runs the source directly by stripping types, so there is no build step.

## Pipeline

```mermaid
flowchart LR
  source[".axm modules"] --> lexer --> parser --> ast["AST"]
  ast --> symbols["symbol table"] --> checker
  ast --> graph["semantic graph"]
  checker --> ir["typed IR"]
  checker -- edges --> graph
  graph --> rules["program rules"] --> reach["reachability"]
  ir --> reach --> codegen["HTML, CSS, JS"] --> validate --> manifest
```

| Stage | File | Input to output | Guarantees afterwards |
|---|---|---|---|
| Lexer | `lexer.ts` | text to tokens | every token has absolute offsets, also inside interpolation |
| Parser | `parser.ts` | tokens to AST | well-formed syntax; recovery per declaration |
| Names | `symbols.ts` | modules to symbol table | each name has one declaration |
| Checker | `checker.ts` | declaration to IR, edges, diagnostics | everything in the type system document |
| Graph | `graph.ts` | AST and edges to graph | canonical, formatting-free |
| Program rules | `session.ts` | graph to diagnostics | acyclic definitions, unique routes, assets exist |
| Reachability | `session.ts` | units to units | nothing emitted that no page can reach |
| Generation | `codegen/` | IR to text | one fragment per declaration |
| Validation | `validate.ts` | files to problems | JS parses; CSS variables, classes, files and references resolve |

A validation problem throws. It means the compiler is wrong, and no output is better than wrong output.

**No separate concrete syntax tree.** The brief asked for one. Its purposes are source-preserving edits and formatting. Edits work by splicing text at AST spans and compiling the result, which preserves comments exactly. A formatter would need trivia; that is the point to add it.

**Name resolution, checking and lowering are one pass.** Typing an expression requires resolving its names, and lowering requires its types. Three passes would traverse the same tree with the same scope, and would need a third tree to carry the results between them.

## Intermediate representation

`ir.ts` defines one IR with these sections:

| Section | Types | Replaces from the brief |
|---|---|---|
| Application | `IrUnit` | Application IR |
| Expressions and state | `IrExpr`, `state` unit | State IR |
| Behaviour and effects | `IrStatement` | Behaviour IR, Effect IR |
| Views and styles | `IrView`, `StyleRule` | Structure IR, Render IR |
| Output | `files: Map<path, content>` | Output IR |

Invariants, relied on by code generation and not checked again:

- Every name is a cell, a local or a declaration. Locals say whether they are *live*, that is, read through a function because their value can change between updates.
- Payload bindings, defaults and interpolation are explicit. Overloaded operations are resolved: `contains` on a list and on a text are different intrinsics.
- Styles are finished CSS declarations over custom properties.
- There are no source positions, so equal meaning gives equal IR.

A separate structure, behaviour or effect IR would be a copy with new names, because no pass would transform one into the next. If a second target is added, the DOM-specific lowering in `codegen/javascript.ts` is where a render IR would be split out.

## Determinism

`Session.compile` is a function of `Input`: an entry path and two functions that read a source and an asset. It reads no clock, environment, locale or directory listing.

| Source of variation | Handled by |
|---|---|
| Order of files and declarations | units sorted by address before anything is emitted |
| Map and set iteration | sorted by code unit wherever order reaches output; never `localeCompare` |
| Generated names | derived from declared names, or from a hash of content for CSS classes |
| Asset names | hash of content |
| Host paths | module paths are relative to the entry; no absolute path is emitted |

`buildId = SHA-256(graph hash, compiler version, language version, library hash, asset hashes)`. The library hash covers the prelude, the runtime and the base stylesheet. There are no other dependencies to record: AXIOM has no packages. There are no build options that affect output.

The compiler's own code is represented by its version number. Changing code generation without changing the version would give two outputs for one `buildId`; the release process must prevent that. `axm verify` compares actual bytes, so it does not rely on this.

## Incremental compilation

The unit of reuse is a declaration.

1. **Parse.** A module is parsed again only if its bytes changed.
2. **Check.** The key of a declaration is the hash of its syntax without positions, plus the names its module can see. While checking, the checker records each *interface* it consults: `Directory.users` means the type of that cell, `User` means the fields of that record, `token:color.ink` means the value of that token. A cached result is reused if the hashes of all recorded interfaces are unchanged.
3. **Generate.** Fragments are cached on the IR unit that produced them.
4. **Link.** Always runs: fragments are joined, validated and hashed.

An interface is narrower than a declaration, which is what stops changes from spreading: editing a function's body leaves its signature, so callers are not checked again. This is the constructive trace approach used by rustc and Salsa, with one level of dependency.

Results with diagnostics are not cached, because diagnostics contain positions and the key does not.

`tests/build.test.ts` asserts the exact set of declarations re-checked for each kind of edit, and compares 120 random edits in a warm session against cold builds, byte for byte.

**Limits.** The cache lives in memory: `axm dev` and long-lived hosts benefit, but a new `axm build` process starts cold. Linking and graph assembly are linear in program size and dominate small rebuilds of large programs; [BASELINE.md](../benchmarks/BASELINE.md) has figures.

## Security

- Generated pages carry a Content Security Policy with `default-src 'none'`, scripts and styles from the same origin only, `connect-src` equal to the declared capabilities, and Trusted Types with no policy allowed.
- Source text reaches output only as JSON string literals or escaped HTML.
- Every generated identifier has a prefix, so no source name can be a JavaScript keyword or global.
- Modules and assets outside the entry directory are refused, also through symbolic links.
- `axm build` refuses to write to a non-empty directory that it did not create.

Not covered: the policy is delivered in a `meta` element, which cannot express `frame-ancestors`. A host should send that header. The compiler has had no external security review.
