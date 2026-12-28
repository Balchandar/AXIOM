# AXIOM

![Four separate parts of an app, labelled Interface, Data, Behavior and Interaction, drift apart. A foundation named AXIOM appears with a differently shaped socket for each part. Each part fits only its own socket, and together they become one working app.](docs/assets/axiom-explainer.gif)

With AXIOM, you define a web application instead of coding it. A person or an AI agent writes definitions of its pages, state, data, behavior and design in `.axm` files. The compiler checks the definitions and builds the HTML, CSS and JavaScript. Nobody writes or edits the built code, and there is no framework underneath.

Definitions still contain logic, such as conditions and calculations, so AXIOM is a small language. It is made only for defining applications.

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

## When you cannot read every line

AI agents write pull requests faster than people can read them. AXIOM does not make those pull requests much shorter. It limits what can go wrong in the lines nobody read.

![The same four mistakes hidden in the same large pull request. In ordinary code, 401 files changed with 8,830 lines added and 8,606 removed, and the type check passes with no errors. In AXIOM, the compiler finds all four and builds nothing: data sent to an unapproved site, nothing shown when loading fails, a search box without a label, and a function that calls itself forever.](docs/assets/unread-change.png)

The AXIOM pull request also changes 401 files. The difference is that a program containing one of these four mistakes does not compile.

What this does not show:

- **It is a staged test.** The apps are generated, and a script added the four mistakes. We chose kinds that AXIOM is designed to catch.
- **Teams have other tools.** Linters, tests and security policies can catch some of these in ordinary code when they are set up.
- **Wrong logic still compiles.** Someone must check that it is the right feature. An agent could also approve a new site by adding it to the `network` list, so review that list.

[How it was measured](examples/customer-search/README.md) says what was compared and how to repeat it.

**Git is the version control system.** The source is `.axm` text, so commits, branches, merges and `git diff` work as usual.

## What you give up

- No third-party components, charts or npm packages. There is no way to call JavaScript.
- No component-local state, timers, storage or server rendering.
- Tested in Chromium only, and not ready for production.

Whether AI agents write AXIOM well has **not** been tested. That experiment comes next and decides whether the project continues. The [evaluation](research/IDEA-EVALUATION.md) explains why, compares AXIOM with earlier projects, and recommends a new name before any release.

## Commands

| Command | Purpose |
|---|---|
| `axm check app.axm` | report errors |
| `axm build app.axm --out dist` | compile |
| `axm verify app.axm --out dist` | check that a build matches its source |
| `axm dev app.axm` | serve, recompiling on each page load |
| `axm inspect app.axm [address]` | show a node and what it uses |
| `axm impact app.axm address` | show what depends on a node |
| `axm diff main:app.axm app.axm` | like `git diff` for a program, but leaves out code that only moved |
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
