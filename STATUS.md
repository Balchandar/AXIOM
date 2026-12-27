# Status

Version 0.1, December 2026. "Done" means that a test demonstrates it; the test is named.

## Milestones

| Milestone | State | Evidence |
|---|---|---|
| 1 Research and architecture | Done | [evaluation](research/IDEA-EVALUATION.md), [decisions](architecture/DECISIONS.md) |
| 2 Language foundation | Done | `tests/conformance.test.ts`, `tests/fuzz.test.ts` |
| 3 First compilation | Done | `tests/compiler.test.ts`, `examples/` |
| 4 Computational behaviour | Done | `tests/browser/` |
| 5 Deterministic and incremental builds | Done | `tests/build.test.ts` |
| 6 Structured editing | Done, without an MCP server or model integration | `tests/edit.test.ts` |
| **7 Authoring experiment** | **Not started; decides whether the project continues** | [design](research/IDEA-EVALUATION.md#the-experiment-that-decides) |

## MVP features

| Area | Implemented | Tested by |
|---|---|---|
| Application | identity, version, target, title, locale, network capability | conformance |
| Structure | pages, routes with parameters, regions, layouts, components, slots, conditions, keyed lists | conformance, browser |
| Design | color, spacing, size, radius, font and breakpoint tokens; hover, responsive and conditional styles | conformance, browser |
| State | typed cells, lists, optionals, enums, derived state, transition-only writes | conformance, browser |
| Behaviour | guards, simultaneous assignment, conditions, matching, navigation | browser/runtime |
| Data | GET, POST, four-state status, decoding by declared type, latest request wins | browser/console, browser/runtime |
| Forms | controlled fields, checkbox, select, validation through derived state | browser/console |
| Output | HTML, CSS, JavaScript, hashed assets, manifest, security policy | build, browser |
| Behavioural equivalence | 4 sequences of 100 random actions against a hand-written page | browser/differential |

## Left out on purpose

| Item | Reason |
|---|---|
| Foreign components | The main obstacle to general use. Needs design that preserves the guarantees; [ADR-010](architecture/DECISIONS.md#adr-010-no-foreign-code-in-01) |
| Component-local state | Needs an identity model for instances; [ADR-004](architecture/DECISIONS.md#adr-004-all-state-is-global) |
| Language server | Pointless effort if the authoring experiment fails. The checker already returns positions |
| Formatter | Same, and needs comments in the syntax tree |
| Optimiser | Only unreachable declarations are removed. No measurement shows a need for more |
| User-defined generics | No example needed them |
| Timers, storage, sockets, request headers, authentication flows | Each widens the closed effect set and needs semantics first |
| Persistent build cache | A cold build of 11,000 lines takes 0.4 s |
| Server rendering, themes, animation, localisation | Outside the recommended scope |
| Mechanised proof of soundness | The type system document says what is argued and what is tested |

## Requested documents

Some requested documents were merged where separate files would have repeated each other.

| Requested | Where |
|---|---|
| Language spec, grammar, type system, semantics | `specification/`, one file each |
| Component model, versioning, error model | [language specification](specification/AXIOM-LANGUAGE-SPEC.md), sections 3 to 6 |
| Effect model, application model | [semantics](specification/AXIOM-SEMANTICS.md), sections 5 and 1 |
| Compiler architecture, intermediate representation, dependency graph, deterministic build | [compiler architecture](architecture/COMPILER-ARCHITECTURE.md) |
| AI authoring protocol, runtime design, baseline, evaluation | as requested |
| Decision records | [one file](architecture/DECISIONS.md) |

## Production readiness

**Not ready. Suitable for experiments only.**

| Criterion | Assessment |
|---|---|
| Correctness | Good for its age: conformance corpus, fuzzing, differential test. No user but its author |
| Security | Sound design; no external review. Request credentials are limited to same-origin cookies |
| Browsers | Chromium only. Firefox and Safari are untested; Trusted Types support varies |
| Accessibility | No axe-core violations in the example; no manual testing |
| Scalability | Compiles 1,800 declarations. Lists above a few thousand rows need virtualisation, which does not exist |
| Observability | Errors go to the console. No hook for reporting them |
| Compatibility | None promised before 1.0 |
| Distribution | Runs from a clone. Not packaged. Apache 2.0 with a [runtime exception](LICENSE-EXCEPTION.md) |
| Continuity | One maintainer |

## Roadmap

1. **Authoring experiment.** Go or stop.
2. If go: choose a name and package the compiler.
3. Foreign component boundary, then component-local state. These change the language most, so they come before tooling.
4. Language server and formatter.
5. Firefox and Safari in tests; security review.
6. 1.0 once three applications not written by the maintainers have been through a language upgrade.
