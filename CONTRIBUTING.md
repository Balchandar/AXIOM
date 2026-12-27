# Contributing to AXIOM

Thank you for your interest in AXIOM. Bug reports, questions, documentation fixes and code are all welcome, and you do not need to be a compiler expert to help.

AXIOM is an early research project with one maintainer. Replies may take a while, and some good ideas will be declined to keep the language small. We will try to explain why.

Please read our [Code of Conduct](CODE_OF_CONDUCT.md) before taking part.

## Ways to help

- **Report a bug.** A small `.axm` file that shows the problem is the most useful thing you can send.
- **Improve the documentation.** If something confused you, it will confuse others.
- **Try the language.** Tell us what you attempted and where it got in your way.
- **Fix an issue.** Leave a comment first, so two people do not do the same work.

Please report security problems privately, as described in [SECURITY.md](SECURITY.md).

## Set up

You need Node 22.18 or later.

```sh
git clone https://github.com/Balchandar/AXIOM.git
cd AXIOM
npm install
npx playwright install chromium   # only for the browser tests
```

There is no build step: Node runs the TypeScript sources directly.

## Before you change something

For small fixes, go straight to a pull request. For anything larger, please open an issue first. It is disappointing to have finished work declined, and a short conversation usually prevents it.

A change to the language needs a [language change proposal](.github/ISSUE_TEMPLATE/language_change.md) before any code. The [decision records](architecture/DECISIONS.md) explain why the language is the way it is, including features that were left out on purpose.

## Make the change

1. Fork the repository and create a branch from `main`.
2. Make the change, with a test that fails without it.
3. Update the documentation it affects.
4. Run the checks:

   ```sh
   npm run typecheck
   npm test
   npm run test:browser
   ```

5. Open a pull request and fill in the template.

### Where tests go

| You changed | Add |
|---|---|
| what the language accepts or rejects | a case in [`conformance/`](conformance/README.md) |
| the compiler, build output or edit protocol | a test in `tests/` |
| what a compiled application does | a test in `tests/browser/` |

### What we look for

- **Focus.** One pull request, one purpose.
- **No new runtime dependencies.** A new development dependency needs a good reason.
- **Clear errors.** Invalid input gets a diagnostic that says what is wrong and where. Diagnostic codes are never reused.
- **Repeatable output.** The same source must always produce the same bytes.
- **Matching documents.** If behaviour changes, the [specification](specification/AXIOM-LANGUAGE-SPEC.md) changes with it.
- **An entry in the [changelog](CHANGELOG.md)** when users would notice the change.

## Review

Review comments are about the code, not about you. Questions are welcome, and so is disagreement with a reason. If a pull request has gone quiet, a polite reminder is fine.

## Licence

Unless you say otherwise, contributions you submit are licensed under the [Apache License 2.0](LICENSE) with the [runtime exception](LICENSE-EXCEPTION.md). There is no separate agreement to sign.

Thank you for helping.
