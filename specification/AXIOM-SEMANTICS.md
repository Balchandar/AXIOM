# AXIOM execution semantics

## 1. Application model

```
A = (I, Σ, S, V, T, D, C, R)
```

| | Component | Declared by |
|---|---|---|
| I | identity | `application` |
| Σ | state: stored cells, derived cells, resource statuses | `state`, `resource` |
| S | structure: pages, routes, view trees | `page`, `component` |
| V | visual system | `design`, `style` |
| T | transitions, each defining one event | `transition` |
| D | data types and resources | `record`, `enum`, `resource` |
| C | contracts: parameter lists, element signatures | everywhere |
| R | capabilities | `network` |

### Semantic graph

`G = (N, L, τ, π)`: nodes, typed edges, node types, node properties.

**Address.** A node's identity. Declarations are `kind.Name`, except `design`. Members append their name: `state.Directory.users`, `design.color.primary`. View nodes are `declaration@alias` when aliased, otherwise a path of `kind[index]` counting siblings of that kind: `page.Home/column[0]/text[1]`, with `then`, `else` or the case name between a condition and its content. Children of an aliased node continue from its alias.

**Edges**: `reads` `writes` `calls` `dispatches` `requests` `navigates` `renders` `uses-type` `uses-token`.

**Canonical form.** Nodes ordered by declaration address, then address; edges by source, kind, target; expressions printed in one canonical spelling; JSON with sorted keys. Positions, comments, commas, the order of declarations and the module that holds them are absent, so they cannot affect the hash.

**Equivalence.** Two programs are *graph-equal* when their hashes are equal. That implies equal behaviour. The converse fails: renaming a local or rewriting `a + b` as `b + a` gives a different graph with the same behaviour.

**Change and impact.** The difference of two graphs is the set of added, removed and changed addresses. A change flows backwards along `reads`, `calls`, `renders`, `uses-type` and `uses-token`. The other edges name a target without observing it, so they count once, for the target itself.

## 2. State

A configuration is `(σ, q, p)`: `σ` maps cells and resources to values, `q` is a queue of events, `p` is the current page with its parameters.

- `σ₀` gives each cell its initial value and each resource `idle`.
- A derived cell denotes its expression evaluated in the current `σ`. Implementations may cache it; caching is not observable.
- Only transitions write cells. Only the resource machinery writes statuses. Nothing else can.

## 3. Transitions

Running an event `t(v…)` in `σ` evaluates the body of `t`, with parameters bound to `v…`, to either *rejection* or a pair `(w, e)` of writes and effects:

- Every expression in the body is evaluated in `σ`, the state **before** the transition. Order does not matter: `set A.x = A.y  set A.y = A.x` swaps.
- `require c` rejects when `c` is false. A rejected transition has no writes and no effects, whatever preceded the `require`.
- `set` adds to `w`. A path that sets one cell twice is a compile error, so `w` is a function.
- `request` and `navigate` append to `e`.

On success, `σ' = σ ⊕ w`; then the effects run in order. A transition is atomic: no view, event or response observes a partial write.

## 4. Updates

An external stimulus is a user event, a response or a history change. Each one runs to completion:

1. Process it, then every queued event, first in first out.
2. Update the view once, from the final `σ`.

Stimuli do not interleave. At most 1,000 events are processed per stimulus; beyond that, the rest are dropped and an error is logged. Only pages that redirect to each other from `on enter` can reach the bound.

## 5. Effects

The effect set is closed: HTTP requests and navigation. There is no clock, randomness, storage or foreign call, so a program's behaviour is a function of its stimuli.

### Requests

`request R(v…)`:

1. If an earlier request of `R` is pending, it is abandoned; its response will be ignored. The latest request wins.
2. `R` becomes `loading`.
3. On completion, `R` becomes `ready(value)` or `failed(error)`, and the event of the matching `on` clause, if any, is processed in the same update.

| Outcome | Status |
|---|---|
| no response, blocked, or refused URL part | `failed(Network)` |
| status outside 200 to 299 | `failed(Status(code))` |
| body is not JSON, or not of the declared type | `failed(Decode(path))`, naming the first offending place |
| otherwise | `ready(value)` |

A resource has one status, shared by all its uses, whatever arguments it was requested with. There is no timeout, retry or cache; programs express retry as an event.

### JSON mapping

| AXIOM | JSON |
|---|---|
| `Text` `Number` `Boolean` | string, number, boolean |
| `List<T>` | array |
| `Optional<T>` | the value, or `null`; when decoding, a missing field is `none` |
| record | object; unknown fields are ignored |
| variant without payload | its name as a string |
| variant with payload | object with `variant` and the payload fields |

An empty body decodes as `null`.

### Navigation

`navigate route` adds a history entry, replaces the page, moves focus to the first `h1`, scrolls to the top, then queues the page's `on enter` events. State survives navigation. Entering the same page with different parameters replaces it.

## 6. Views

A view denotes a tree computed from `σ`. After an update the document equals the tree for the new state. Identity is preserved where it is meaningful:

- A branch of `if` or `match` keeps its nodes while the same case is selected, even if bound values change.
- A row of `for` keeps its nodes while its key is present; moving it preserves focus. Equal keys are paired in order of occurrence.
- **Controls show state.** After every event, `field`, `checkbox` and `select` display the value in `σ`, even when the transition was rejected.

Text always enters the document as text. No construct interprets a string as markup or code.

## 7. Operations

| Case | Result |
|---|---|
| `a / 0`, overflow | IEEE 754: infinity or NaN; interpolation shows `Infinity`, `NaN` |
| `n.mod(d)` | `n - d * floor(n / d)`, the sign of `d` |
| `n.round()` | nearest integer, halves toward positive infinity |
| `n.fixed(d)` | `d` truncated and clamped to 0 to 20 decimals |
| `t.length` | Unicode code points |
| `t.lower()`, `t.upper()` | Unicode default mapping, independent of locale |
| `t.toNumber()` | decimal digits with optional sign and fraction, else `none` |
| `l.sortBy(f)` | stable; numbers ascending, text by UTF-16 code unit |
| `l.sum(f)` on `[]` | `0` |
| `==` | structural; numbers by IEEE equality |

## 8. Failure

A well-typed program has no exceptions to handle. If generated code throws, that is a defect in the compiler or runtime, or exhaustion of memory or stack. It is contained: a failed transition writes nothing; a failed render shows a message, and the application remains navigable. The error is logged to the console.
