# Authoring protocol

How a tool or an AI agent reads and changes an AXIOM program by meaning instead of by text. It is implemented in `compiler/src/edit.ts` and by the `inspect`, `impact`, `diff` and `edit` commands. It needs no model and is not tied to one.

## Principles

- **Source files stay authoritative.** An edit is a splice into `.axm` text, so comments, formatting and Git history survive.
- **Nothing is trusted.** Every value is parsed as the syntactic category it stands for, and the whole edited program is compiled before anything is returned.
- **All or nothing.** The caller gets a valid program or a rejection. There is no partial application.

## Reading

```sh
axm inspect app.axm                          # declarations and the graph hash
axm inspect app.axm component.Filters@search # one node: properties, children, uses, usedBy
axm impact  app.axm state.Directory.search   # everything that depends on a node
axm graph   app.axm                          # the whole graph
```

Addresses are defined in the [semantics](../specification/AXIOM-SEMANTICS.md#semantic-graph). Give a node an `@alias` if it will be edited repeatedly: positional addresses shift when siblings are inserted.

## Comparing

```sh
axm diff main:web/app.axm feature:web/app.axm   # two Git commits
axm diff HEAD:web/app.axm web/app.axm           # the last commit and the files on disk
axm diff before/app.axm after/app.axm --json    # two directories, for a tool to read
```

Git is the version control system, and `git diff` is enough for most changes. This command helps when a change is mixed with code that moved between files. The output is program text: for each declaration whose meaning changed, its removed and added lines. A declaration that only moved to another module is left out, and so are imports. `--json` prints the `added`, `removed`, `changed` and `affected` addresses instead, as in an edit's [result](#result).

A Git version is written as Git writes it, `revision:path`, and is read from the repository without checking it out. Both versions must compile.

Formatting, comments and the module that holds a declaration are not part of the model, so changing them reports nothing. Renaming a declaration shows it as removed and added.

## Changing

```sh
axm edit app.axm request.json            # validate and report
axm edit app.axm request.json --write    # also update the source files
```

```json
{
  "base": "<graph hash>",
  "changes": [
    { "op": "set", "target": "design.color.primary", "property": "value", "expect": "#1D4ED8", "value": "#1E40AF" }
  ]
}
```

`base` is the graph hash the author read. If the program has changed in meaning since, the request is refused. Reformatting does not count.

| Operation | Fields | Effect |
|---|---|---|
| `set` | `target`, `property`, `value`, optional `expect` | Replaces a property. On an element it may also add a missing argument or a `style.` property |
| `insert` | `parent`, `source`, `at`: `"first"`, `"last"` (default) or `{ "before": address }` | Adds a view node |
| `replace` | `target`, `source` | Replaces a node or a whole declaration, which must keep its kind and name |
| `remove` | `target` | Removes a node or declaration |
| `declare` | `module`, `source` | Appends a declaration to a module |

`value`, `expect` and `source` are AXIOM fragments, so a text is written `"\"Monthly revenue\""`. `expect` compares meaning: `#1d4ed8` matches `#1D4ED8`.

Property names are those shown by `inspect`: `text`, `style.gap`, `style hover.color`, `on click`.

Changes apply in order, and each one addresses the program left by those before it. The program may be ill-typed in between, for example while a parameter and its uses are changed one by one. Only the end result must be valid.

**Imports are maintained automatically.** Declaration names are unique, so the engine adds the imports an edit needs and removes those whose target is gone.

## Result

```json
{
  "ok": true,
  "diagnostics": [],
  "graphHash": "…",
  "buildId": "…",
  "diff": { "added": [], "removed": [], "changed": ["design.color.primary"] },
  "affected": ["component.InviteForm", "page.Invite"],
  "outputs": ["app.css", "manifest.json"],
  "modules": ["shell.axm"],
  "written": false
}
```

`affected` (abridged here) lists unchanged nodes that depend on a changed one. `outputs` lists files whose bytes differ.

| Rejection | Meaning |
|---|---|
| AXM7001 | the program does not compile before the edit |
| AXM7002 | `base` is stale |
| AXM7003 | a fragment is not valid syntax |
| AXM7004 | a change leaves the program impossible to analyse |
| AXM7005 | the result does not compile; `diagnostics` says why |
| AXM7010 | no such node or module |
| AXM7012 | unknown operation |
| AXM7013 | a replacement declaration has another kind or name |
| AXM7014 | `expect` does not match |
| AXM7015 | no such property |
| AXM7016 | the sibling is not a child of `parent` |
| AXM7017 | the parent cannot contain nodes |

## Difference from the brief

The brief sketched a `CHANGE { TARGET … }` syntax. JSON is used instead: every agent framework already produces and validates it, and a second grammar would need its own parser, errors and documentation.

## Not provided

- **Renaming** across uses. It needs `replace` at each use today.
- **Merging** two edits made from one base. The later one is refused.
- **Removing a property.** Replace the element.
- **An MCP server.** The commands are usable from any agent that can run a process. A server should follow the authoring experiment, which will show which operations agents need.
- **Authorisation.** The protocol validates programs, not callers. Whoever can write the files can make any valid change.
