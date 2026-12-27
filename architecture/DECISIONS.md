# Architecture decisions

Each is accepted for version 0.1.

## ADR-001 First-order, total language

**Decision.** No recursion, loops, first-class functions or user-defined generics. Lists have a fixed set of operations that take lambdas.
**Why.** Termination and static analysis hold by construction. It is the only property that competitors with general functions cannot match.
**Cost.** Some algorithms cannot be written, such as walking a tree of unknown depth, including rendering one. They belong behind an API, or in a future foreign boundary.

## ADR-002 A transition is its event

**Decision.** `transition T(x: X) { … }` defines both. `T(v)` is an event value.
**Alternative.** Separate `event` and `transition … on event`, as in the brief. It allows several reactions to one event, but then needs a rule for their order and for conflicting writes, and every simple case is written twice.
**Cost.** Two unrelated modules cannot react to one event independently. One transition must set both states.

## ADR-003 Simultaneous assignment

**Decision.** All expressions in a transition read the state before it. Setting a cell twice on one path is an error.
**Why.** Statement order carries no meaning, so inserting or moving a statement cannot silently change others. That matters most when edits are made by tools.
**Cost.** People used to imperative code expect to read what they have just written.

## ADR-004 All state is global

**Decision.** Components are functions of their parameters. State lives in `state` declarations.
**Why.** One place to look, serialisable, addressable, trivially inspectable.
**Cost.** Per-instance state, such as an open menu in each row, needs a key kept in global state. This will hurt in large applications and is the first thing to revisit after the authoring experiment.

## ADR-005 Address and hash are different things

**Decision.** A node is identified by its address and versioned by its hash. Declaration names are unique in the program.
**Alternative.** Identify nodes by content hash, as Unison does for definitions. An edit target must survive being edited, so a hash cannot serve.
**Cost.** Large applications need naming discipline, because there are no namespaces.

## ADR-006 Text files are the source; the graph is derived

**Decision.** The graph is computed and never stored as truth.
**Why.** Git, review, search and editors keep working.
**Cost.** Every edit is parsed again. Measured in milliseconds, this does not matter.

## ADR-007 One typed IR

**Decision.** One IR with four sections, instead of the seven representations in the brief.
**Why.** See [COMPILER-ARCHITECTURE.md](COMPILER-ARCHITECTURE.md#intermediate-representation). A representation is justified by a transformation or an invariant, and there were not seven of either.

## ADR-008 Re-read bindings after each update

**Decision.** After an update, every live binding on the page is evaluated again, and the DOM is touched only where the value differs. Derived cells are memoised by their inputs.
**Alternatives.** A virtual DOM allocates a tree for each update. Fine-grained signals do the least work but add a subscription graph to the runtime. Compile-time dependency masks are possible, since the compiler knows every read.
**Why.** It is the smallest correct design, and measurements show updates on 5,000 rows dominated by browser layout, not by this work.
**Cost.** Work is proportional to bindings on the page, not to what changed. If that shows up in a profile, dependency masks can be added without changing the language.

## ADR-009 Closed effects, literal origins

**Decision.** HTTP and navigation only. The origin of a URL is a literal.
**Why.** The set of hosts an application can contact is decidable, and can be given to the browser as a policy.
**Cost.** No per-environment base URL, timers, storage or sockets. Use relative URLs and route by environment at the host.

## ADR-010 No foreign code in 0.1

**Decision.** There is no escape hatch, and adding one is treated as a language design problem.
**Direction.** A `foreign` element declaration with typed properties and events, backed by a custom element and counted in the capability list. Its guarantees must be stated separately, since foreign code is neither total nor bound to declared origins.

## ADR-011 TypeScript on Node, without dependencies

**Decision.** The compiler is TypeScript, run directly by Node 22.18 or later. Development dependencies are `typescript`, `@types/node`, `playwright` and `axe-core`.
**Why.** Fast to change, and generated JavaScript can be tested against the runtime in one process.
**Cost.** Slower than a native compiler, by an unmeasured amount. Revisit when the language is stable and programs are large.
**Note.** Node does not strip types inside `node_modules`, so publishing to npm needs a compile step.

## ADR-012 Names

| Thing | Name | Note |
|---|---|---|
| Language | AXIOM, working title | collides; see the [evaluation](../research/IDEA-EVALUATION.md#naming) |
| File extension | `.axm` | |
| Command | `axm` | the npm package `axm` belongs to someone else; the command name does not need it |
| Language version property | `axiom` | `language` was ambiguous with the document's language, which is `locale` |
| Types | `Text` `Number` `Boolean` `List` `Optional` `Remote` | whole words, no abbreviations |
| Layout elements | `column` `row` `grid` `region` | describe purpose, not HTML tags |
| Declarations | capitalised, except functions | tells components from elements and constructors from calls at a glance |
| Diagnostics | `AXM` and four digits: 1 syntax, 2 names, 3 types, 4 views, 5 accessibility, 6 unused code, 7 edits | codes are never reused |
| Dropped from the brief | `space`, `flow`, `event`, `content` | `space` and `flow` only grouped declarations and added nesting; `event` see ADR-002; `content` is now `slot` |

## ADR-013 Commit to accessibility rules as errors

**Decision.** Names for controls, `alt` for images, labels for landmarks and handlers only on interactive elements are compile errors. Contrast is a warning, because it is only partly decidable.
**Why.** They are cheap to check when elements are built in, and expensive to retrofit.
**Cost.** Drafts do not compile until they are labelled.
