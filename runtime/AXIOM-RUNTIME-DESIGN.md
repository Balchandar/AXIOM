# Browser runtime

`runtime.js` is about 550 lines of type-checked JavaScript, copied unchanged into every build. It implements the [execution semantics](../specification/AXIOM-SEMANTICS.md) and nothing else.

## Boundary

The runtime knows nothing about AXIOM source, addresses or styles. Generated code calls it with functions and plain data. It does not contain `eval`, `Function`, `innerHTML` or any other way to turn a string into code or markup, and generated pages use Trusted Types to have the browser refuse them.

| Responsibility | Functions |
|---|---|
| Rendering | `text` `element` `link` `select` `withId` `branch` `each` |
| State | `state` `derive` |
| Events and transitions | `transition` `dispatch`, internally `drain` and `step` |
| Requests | `resource`, internally `request` `load` `settle` `decode` |
| Navigation | `start`, internally `resolve` `navigate` `show` |
| Language operations | `ops` `equal` `tag` `urlPart` |

## Update cycle

```
click, response, history change
  └─ drain
       ├─ run the stimulus, then each queued event
       │     └─ step: run transition ─ rejected ─▶ discard
       │              └─ accepted ─▶ commit writes ─▶ run effects
       └─ render once: every live binding re-reads its value
```

`drain` is synchronous and not re-entrant. A DOM event raised while it runs is queued.

## Views

A *view* is a function that inserts nodes and registers *updates*, functions that re-read one value and write it if it differs. A *block* is a set of parts that are mounted and removed together: a page, the chosen arm of a `branch`, or a row of `each`.

`branch` and `each` keep a comment node as their end marker, so they work anywhere, including between siblings and directly inside a table. `each` moves only rows that are out of order relative to the previous list; appending moves nothing. Moving a node in the DOM blurs it, so `render` gives focus back to an element that survived the update.

`value`, `checked` and `disabled` are compared with the element's property, not with the last value written. That is how a control returns to the state's value after a rejected input.

## Failures

| Failure | Containment |
|---|---|
| Response of the wrong shape | `decode` rebuilds data by declared type and reports the path; nothing unchecked enters state |
| Superseded or late response | compared by its `AbortController` and ignored |
| Redirect cycle | 1,000 events per stimulus |
| Exception in generated code | caught at transition, effect and render; logged; other pages stay reachable |

## Known limits

- Updates cost time proportional to the bindings on the page ([ADR-008](../architecture/DECISIONS.md#adr-008-re-read-bindings-after-each-update)).
- Moving a row preserves focus but not the scroll position of an element inside it.
- Pages are served from the root of an origin: asset URLs are absolute.
- The host must answer unknown paths with `index.html`.
- Back and forward scroll to the top instead of restoring the position.
- The runtime is not minified and is included whole.
