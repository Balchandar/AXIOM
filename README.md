# AXIOM

![Four separate parts of an app, labelled Interface, Data, Behavior and Interaction, drift apart. A foundation named AXIOM appears with a differently shaped socket for each part. Each part fits only its own socket, and together they become one working app.](docs/assets/axiom-explainer.gif)

AXIOM is a small language for web front ends. You describe pages, state, transitions, data and design in `.axm` files, and the compiler turns them into plain HTML, CSS and JavaScript. There is no framework underneath and no JavaScript in the source.

It is a research project testing one question: is generated front-end code easier to trust when the language itself limits what an application can do?

```
state Tally {
  count: Number = 0
  derive parity: Text = if Tally.count.mod(2) == 0 then "even" else "odd"
}

transition Add(amount: Number) {
  require Tally.count + amount >= 0
  set Tally.count = Tally.count + amount
}

page Home at "/" {
  title: "Counter: {Tally.count}"

  region(role: "main") {
    heading(text: "Counter", level: 1)
    text(value: "{Tally.count} is {Tally.parity}")
    row {
      button(label: "Decrease") { on click -> Add(-1) }
      button(label: "Increase") { on click -> Add(1) }
    }
  }
}
```

## Try it

You need Node 22.18 or later.

```sh
npm install
npm run axm -- dev examples/enterprise-console/app.axm --mock examples/enterprise-console/mock.json
```

Open http://localhost:4173. The example has a user table with search and filters, a validated form that posts to a mock API, and routed detail pages. Edit an `.axm` file and reload.

To produce files you can host:

```sh
npm run axm -- build examples/counter/app.axm --out dist
```

Serve `dist` from the root of a domain, and answer unknown paths with `index.html`.

## What you get

- **Programs that end.** There is no recursion and no open-ended loop, so every transition and every render finishes.
- **Known network access.** An application lists the origins it may contact. The compiler rejects any other, and the browser enforces the same list through a Content Security Policy.
- **Data you can rely on.** Responses are checked against their declared type before they reach state.
- **Accessible by default.** A button that does nothing, an image without `alt` or an unlabelled field does not compile.
- **Repeatable builds.** The same source gives the same bytes, and `axm verify` checks a build against its source.
- **Edits by meaning.** Tools can ask what depends on a node, change one property, and have the result checked before a file is written.

## Review the real change in Git

Git is the only version control system for AXIOM programs. The source is `.axm` text, and commits, branches, merges and pull requests work as usual.

A pull request written by an AI agent can touch hundreds of files, and the reviewer has to find the lines that matter. For AXIOM programs, one extra Git command shows the program lines that changed, without code that only moved.

![The same update shown twice. In TypeScript and React, git diff reports 401 files changed, 8,824 lines added and 8,601 removed. In AXIOM, git diff-axiom prints the 4 declarations that changed: 13 lines added and 1 removed.](docs/assets/semantic-diff.png)

Put `axm` on your path by running `npm link` in a clone of this repository. Then add the command to your own repository, with the path of your entry file:

```sh
git config alias.diff-axiom '!f() { axm diff "$1:app.axm" "$2:app.axm"; }; f'
git diff-axiom main feature
```

The output is source text from the two commits, not a summary or a guess at intent. The compiler recognises a declaration after it moves, so it can be left out.

**Read the picture fairly.** Both apps are generated for this test, and a script made the change, not an AI agent. It is a favourable case, because 200 files were reorganised while one feature was added. In Git, that also changes 401 AXIOM files. In React, the feature alone is 25 changed lines and easy to review. You can [repeat the measurement](examples/semantic-diff/README.md).

## What you give up

- No third-party components, charts or npm packages. There is no way to call JavaScript.
- No component-local state, timers, storage or server rendering.
- Tested in Chromium only, and not ready for production.

Whether AI agents write AXIOM well has **not** been tested. That experiment comes next and decides whether the project continues. The [evaluation](research/IDEA-EVALUATION.md) explains why, compares AXIOM with Elm, Mint, Jac and A2UI, and recommends a new name before any release.

## Commands

| Command | Purpose |
|---|---|
| `axm check app.axm` | report errors |
| `axm build app.axm --out dist` | compile |
| `axm verify app.axm --out dist` | check that a build matches its source |
| `axm dev app.axm` | serve, recompiling on each page load |
| `axm inspect app.axm [address]` | show a node and what it uses |
| `axm impact app.axm address` | show what depends on a node |
| `axm diff main:app.axm app.axm` | show the program lines that changed between two files or Git commits, without moved code |
| `axm edit app.axm request.json [--write]` | validate or apply a structured edit |

Run them as `npm run axm -- <command>`.

## Find your way around

| To learn | Read |
|---|---|
| the language | [specification](specification/AXIOM-LANGUAGE-SPEC.md), [types](specification/AXIOM-TYPE-SYSTEM.md), [semantics](specification/AXIOM-SEMANTICS.md), [grammar](specification/AXIOM-GRAMMAR.ebnf) |
| what works and what does not | [status and roadmap](STATUS.md) |
| how it is built | [compiler](architecture/COMPILER-ARCHITECTURE.md), [runtime](runtime/AXIOM-RUNTIME-DESIGN.md), [decisions](architecture/DECISIONS.md) |
| how tools edit programs | [authoring protocol](architecture/AI-AUTHORING-PROTOCOL.md) |
| how fast it is | [baseline](benchmarks/BASELINE.md) |

## Develop

```sh
npm run typecheck
npm test                 # language, compiler, build and edit tests
npx playwright install chromium
npm run test:browser     # generated applications in a real browser
npm run bench            # about a minute
```

## Contributing

Contributions of every size are welcome. [CONTRIBUTING.md](CONTRIBUTING.md) explains how to start, and everyone taking part is asked to follow the [Code of Conduct](CODE_OF_CONDUCT.md). For questions, see [SUPPORT.md](SUPPORT.md).

Please report security problems privately, as described in [SECURITY.md](SECURITY.md).

## License

[Apache License 2.0](LICENSE), with a [runtime exception](LICENSE-EXCEPTION.md): you can ship applications built with AXIOM without including its licence or a notice.
