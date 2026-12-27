# Conformance corpus

Language-level cases, independent of the compiler's internals. An alternative AXIOM implementation should pass them unchanged.

Each `.axm` file here holds many cases. A line starting with `//!` begins one:

| Header | Meaning |
|---|---|
| `//! ok <title>` | the program is valid and produces no diagnostics |
| `//! AXM3000 2:14 <title>` | the first diagnostic has this code, at this line and column of the case |

Line 1 is the line after the header. `preamble.axm` is appended to every case, unless its title contains `[standalone]`. `tests/conformance.test.ts` runs the corpus.
