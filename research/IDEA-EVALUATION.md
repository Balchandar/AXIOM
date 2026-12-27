# Idea evaluation

Assessed December 2026. Claims are marked by how well they are supported:

- **[V]** read in a primary source for this evaluation, or measured in this repository
- **[S]** reported by a search result that was not opened; treat as a lead
- **[K]** general knowledge, not re-checked
- **[O]** opinion

## Verdict

**Conditional go, as a research compiler. Not yet a go as a product or a public language.**

AXIOM is technically feasible: the MVP in this repository compiles interactive applications, with tests. Feasibility was never the hard question, because Elm and Mint proved it years ago. Two questions decide whether AXIOM deserves to exist, and the compiler does not answer either:

1. Can AI agents author AXIOM, a language absent from their training data, at least as reliably as they author TypeScript with a good type checker?
2. Is there an audience whose need for enforceable limits outweighs losing the JavaScript ecosystem?

If the first answer is no, the central premise fails and the project should stop. It is cheap to test, so it is the next milestone.

## What was wrong in the brief, and what replaced it

| Assumption in the brief | Problem | Decision |
|---|---|---|
| `A = (I, S, V, E, T, D, C, R)` is the application | It has no component for state, the thing transitions act on | State added: `A = (I, Σ, S, V, T, D, C, R)`; events are folded into `T` |
| Events and transitions are separate declarations | Every event needs a transition of nearly the same name, and several handlers for one event raise an ordering question | A transition declares its event: `SelectUser(user)` creates the event, its body is the reaction |
| One property edit gives a new build identity, and the graph ignores formatting | If identity hashes source text, a comment changes it; if it hashes meaning, it does not. Both were required | `buildId` covers meaning. The manifest separately records source hashes |
| Nodes have stable identity and are content-addressed | A content hash changes on every edit, so it cannot be the identity an edit targets | Two notions: the *address* names a node, the *hash* names its content |
| Seven intermediate representations | Four of the seven would be renamed copies with nothing enforced between them | One typed IR with four sections, an explicit graph, and an output set |
| No general-purpose escape hatch, ever | Without any foreign boundary there are no charts, maps, rich text or payments. Elm's equivalent boundary, ports, exists because it was needed [K] | Upheld in 0.1. A typed foreign-element contract is the top design item after the authoring experiment |
| "Genuinely new computational model" | Unidirectional state, typed messages, exhaustive matching and effects as data are Elm's | The claim is dropped; see "What is different" |
| The language is called AXIOM | The name is taken several times over in this exact field | Keep as a working title; rename before publishing. See [Naming](#naming) |

## Prior art

### Direct competitors

| Project | What exists | Taken | Rejected or missing |
|---|---|---|---|
| **Elm** | Typed functional language for web applications; the Elm Architecture; no runtime exceptions in practice [K] | Single state, messages as data, effects as data, helpful errors | General recursion and higher-order functions; markup as function calls. No graph or edit protocol |
| **Mint** | Language for single-page applications with components, stores and styles built in; its README says it is converging on 1.0 [V] | Evidence that styles and routes belong in the language | Inline JavaScript interop; general functions [K] |
| **Jac** | "Built for coding agents", one compiler for front end, back end and data, ships an MCP server [V] | Confirms the market thesis, and that AXIOM is not first to it | Whole-stack scope; access to all of PyPI and npm, the opposite of a closed language |
| **ArtScript** | Full-stack web language aimed at agents, by its author's description [S] | | Not examined: no repository was found |
| **GlyphLang** | "AI-first" backend language [V] | | Different tier |

Jac is the project to watch. It has the same thesis, a head start and far wider reach.

### Declarative UI systems

| Project | What exists | Relation to AXIOM |
|---|---|---|
| **HTML, Web Components** | The target platform. Untyped attributes; behaviour needs JavaScript | Compiled to. Custom elements are the likely shape of a future foreign boundary |
| **SwiftUI, Flutter** | Declarative views inside general-purpose languages [K] | Confirms the view model. Neither can bound what a view does |
| **QML** | Declarative syntax with property bindings; behaviour written as embedded JavaScript [K] | The warning: once a host language is allowed in expressions, analysis ends |
| **A2UI** | Google's JSON protocol for agents to describe interfaces from a client's approved component catalogue. Specification v1.0 linked from the repository [V]; renderers for several frameworks [S] | The strongest "you do not need a language" argument. It covers interfaces an agent streams at run time, and needs a host application. AXIOM covers the application itself. For generated panels inside an existing product, use A2UI, not AXIOM |

### Foundations

| Work | Used for | Not used |
|---|---|---|
| **Unison** | Content-addressed definitions, perfect incremental compilation, and an MCP server through which agents edit and typecheck a codebase [V]. It has already shipped the "agent edits a semantic codebase" idea | Storing code in a database instead of text files, which loses Git, review and editors |
| **WebAssembly Component Model** | Typed interfaces with explicit capabilities. Still developed through WASI developer previews, whose releases are described as usable outside the browser [V] | Not a browser target in 2026 without a transpiler [K]. Rejected as an output format |
| **Functional reactive programming** | Derived state as a pure function of state | Signals and streams over time: harder to inspect than a transition list |
| **Statecharts, XState** | Guards and explicit transitions | Hierarchical and parallel states: useful, but not needed to test the thesis |
| **rustc queries, Salsa** | Dependency recording and early cutoff: re-run a query only if an input it read has changed [S] | A general query engine; the unit graph here is one level deep |
| **Nix, Bazel** | Hash of inputs as identity [K] | Sandboxing and remote caches |

## What is different

No single feature here is new. This combination was not found in any project examined, which is weaker than saying none exists:

1. **Totality.** There is no recursion, no unbounded loop and no user-defined higher-order function, so every transition and every render terminates. Elm, Mint and Jac cannot promise this.
2. **Capabilities the browser enforces.** URL origins must be literals, so the compiler knows every host an application can contact, rejects undeclared ones, and writes the same list into a Content Security Policy. A test shows the browser refusing an ungranted request.
3. **An application graph with addresses, impact and checked edits** as a compiler interface, over ordinary text files.
4. **Accessibility rules in the type system.** A button without a handler, an image without `alt`, a clickable container and an unlabelled field are compile errors.

The honest pitch is therefore not "a new computational model". It is: **a small language in which generated front ends can be bounded, checked and diffed by meaning.** [O]

## The AI argument, examined

**Against:** models are weaker in languages they have seen little of. A survey of low-resource and domain-specific languages reports this consistently ([arXiv 2410.03981](https://arxiv.org/abs/2410.03981)) [S]. AXIOM has a training corpus of zero.

**For:**

- Type errors dominate. One study attributes about 94% of compilation errors in generated TypeScript to failed type checks and 6% to syntax, and halves compilation errors by constraining decoding with types ([arXiv 2504.09246](https://arxiv.org/abs/2504.09246)) [S]. A small language with precise errors attacks the larger share.
- Structured edits help somewhat. CodeStruct reports 1.2 to 5.0% higher accuracy on SWE-bench Verified and 12 to 38% fewer tokens for most models, against string-matching edits ([arXiv 2604.05407](https://arxiv.org/abs/2604.05407)) [S].
- The entire language fits in a prompt. The specification and grammar in this repository are shorter than many framework guides.

**Weighing it** [O]: the edit result applies to any language with a parser, so it does not favour AXIOM. The strongest alternative is not another language: it is TypeScript with a strict lint profile, a restricted component library and an AST edit tool. That keeps the corpus and the ecosystem, and gives up totality and provable capabilities. AXIOM must beat *that*, not raw React.

### The experiment that decides

Give several models the same 30 tasks (10 new applications, 20 edits) in two conditions: AXIOM with its specification in the prompt and the compiler in the loop, and the restricted TypeScript profile above with its own checker in the loop. Hidden browser tests judge the results.

| Outcome | Action |
|---|---|
| AXIOM's task success is at least equal, with fewer repair rounds or fewer escaped defects | Continue; design the foreign boundary |
| Success is within 10 points, but AXIOM catches capability or accessibility defects that the baseline ships | Continue only for regulated or sandboxed use |
| AXIOM is more than 10 points worse with current models | Stop; publish the graph and edit protocol as tooling for TypeScript |

This has not been run. Nothing in this repository is evidence that agents write AXIOM well.

## Risks

| Risk | Severity | State |
|---|---|---|
| Agents author it worse than TypeScript | Fatal | Untested |
| No ecosystem: no component libraries, charts or integrations | Fatal for general use | Accepted for 0.1; foreign boundary proposed |
| Demand for exceptions grows the language into a general-purpose one | High | Additions must preserve totality and static capabilities |
| All state is global; per-instance state must be keyed by hand | High for large applications | Known limit of Elm-style designs. No solution yet |
| One maintainer owns a compiler, a runtime, a component set and their security | High | about 4,700 lines, no runtime dependencies |
| The built-in element set decides what applications can look like | Medium | 21 elements and 26 style properties today |
| Client rendering only: blank page without JavaScript, weak for public content | Medium | Aimed at applications behind a login |

## Unsolved research problems

1. **Local component state without losing addressability.** Instances are created by data, so their state needs identity derived from keys.
2. **A foreign boundary that keeps guarantees.** Foreign code is not total and can bypass declared network access unless isolated, for example in a sandboxed frame.
3. **Semantic equivalence.** The graph hash is syntactic below the declaration level: renaming a parameter changes it. Full program equivalence is undecidable in general, and although AXIOM is total, a useful normal form has not been worked out.
4. **Merging concurrent semantic edits.** The protocol rejects a stale base; it does not merge.
5. **Migration.** How stored addresses and programs move from one language version to the next.

## Recommended scope

- **Target:** internal tools, dashboards and forms, where the generated code must be reviewable and its reach provable.
- **Not a target:** marketing sites, content sites, games, editors, or anything that needs a third-party widget.
- **Not built, deliberately:** language server, optimiser beyond removal of unreachable declarations, user-defined generics, timers, storage, animation, server rendering, themes. Each is listed with its reason in [STATUS.md](../STATUS.md).

## Naming

`AXIOM` collides with established names in the same field:

- **Axiom**, a computer algebra system with its own programming languages, begun at IBM in 1971 as Scratchpad [S]
- **`axiom-lang` on npm**, described as "The Axiom programming language" [V]
- **Axiom, RCOLKITT/Axiom on GitHub**, which compiles specifications into verified AI-generated code: the same audience [V]
- **Axiom (axiom.co)**, an observability company that owns the `axiom` npm package and ships an AI SDK [V]

A new project would be hard to find by search and may meet a trademark objection. That needs a lawyer, not this document. **Rename before any public release.** On npm in December 2026, `tessera-lang`, `latticework` and `declara` were unclaimed [V]; domains and trademarks were not checked. Of these, *Tessera*, a tile in a mosaic, fits a language of small typed pieces. The choice belongs to the owner, so nothing has been renamed.

Names inside the project are settled in [DECISIONS.md](../architecture/DECISIONS.md#adr-012-names).

## Sources

Read directly: READMEs of [Mint](https://github.com/mint-lang/mint), [Elm](https://github.com/elm/compiler), [Unison](https://github.com/unisonweb/unison) and its [MCP guide](https://github.com/unisonweb/unison/blob/trunk/docs/mcp.md), [A2UI](https://github.com/google/A2UI), [Jac](https://github.com/jaseci-labs/jac), [GlyphLang](https://github.com/glyphlang/glyph), [RCOLKITT/Axiom](https://github.com/RCOLKITT/Axiom) and the [Component Model](https://github.com/WebAssembly/component-model); npm registry metadata.

From search results only: the three papers linked above, [Armin Ronacher, "A Language For Agents"](https://lucumr.pocoo.org/2026/2/9/a-language-for-agents/), the [Salsa chapter of the rustc guide](https://rustc-dev-guide.rust-lang.org/queries/salsa.html), [Google's A2UI 1.0 announcement](https://developers.googleblog.com/en/a2ui-10-build-delightful-fast-reliable-agentic-experiences/), and [Axiom on Wikipedia](https://en.wikipedia.org/wiki/Axiom_(computer_algebra_system)).
