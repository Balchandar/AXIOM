# Performance baseline

Recorded in December 2026 with `npm run bench`, on a shared virtual machine: Node v22.24.0, Linux 6.18.44-fc-v5796, 4 x Intel(R) Xeon(R) Processor @ 2.10GHz, 15 GB memory. Shared hardware is noisy. Compare columns within a run, not these numbers with another machine's.

All times are milliseconds, as `median (95th percentile)`.

## Compiler

| Features | Units | Source lines | Parse | Check and lower | Cold compile | Label change | Token change | No change |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 10 | 95 | 554 | 1.9 (3.7) | 3.7 (9.0) | 23.0 (38.2) | 6.2 (8.8) | 6.1 (11.0) | 3.1 (4.2) |
| 50 | 455 | 2754 | 11.5 (18.6) | 12.8 (24.2) | 103 (116) | 19.9 (32.0) | 22.9 (33.7) | 13.2 (15.3) |
| 200 | 1805 | 11004 | 31.3 (50.1) | 37.8 (57.6) | 383 (403) | 84 (103) | 106 (151) | 63.1 (72.3) |

The input is synthetic, from `generate.ts`: each feature is a module with a record, a state, a resource, four transitions, a component and a page. Module sources come from memory; file access is excluded. 20 runs (10 for 200 features) after three warm-up runs, with a forced collection before each.

- *Parse* and *Check and lower* time those stages alone. *Cold compile* is a new session: all stages, output validation and hashing.
- *Label change* and *Token change* edit one text or one color in a warm session. *No change* recompiles identical input.

Reading the results:

- A one-line change costs about a quarter of a cold compile. It is not proportional to the change: *No change* shows the fixed cost of assembling the graph, linking, validating and hashing, which grows with the program.
- An early version spent 193 ms on *No change* at 200 features, because it serialised and hashed the whole graph every time. Hashing per declaration reduced that to about 60 ms.
- Parsing and checking are under a fifth of a cold compile at 200 features. The rest is hashing, graph construction, linking and validation, so that is where to look first for speed.
- At 10 features everything is imperceptible. Incremental compilation is not a reason to choose AXIOM at that size.

## Output size

| Application | app.js | app.css | runtime.js | Total | Total gzip |
|---|---:|---:|---:|---:|---:|
| counter | 1053 | 1189 | 21465 | 24340 | 8116 |
| enterprise-console | 13281 | 3117 | 21465 | 38529 | 11602 |
| generated, 50 features | 175890 | 1652 | 21465 | 199646 | 17341 |

Bytes, not minified. `Total` includes `index.html`. The generated application repeats itself, so its compressed size is unrealistically small. Every application pays for the whole runtime; the counter is almost nothing else.

## Browser

Chromium 159.0.8154.112, headless, on the same machine, from a loopback server.

| Rows | Implementation | First contentful paint | Select one | Change every 10th | Reverse | Clear | Heap, KiB |
|---:|---|---:|---:|---:|---:|---:|---:|
| 1000 | AXIOM | 32.0 (40.0) | 3.3 (5.2) | 23.5 (45.4) | 43 (102) | 5.0 (6.5) | 1441 |
| 1000 | hand-written DOM | 16.0 (24.0) | 2.9 (4.9) | 22.6 (36.2) | 38.5 (70.6) | 1.1 (5.6) | 395 |
| 5000 | AXIOM | 32.0 (48.0) | 12.8 (25.7) | 146 (303) | 250 (430) | 24.3 (46.7) | 6458 |
| 5000 | hand-written DOM | 20.0 (28.0) | 14.2 (33.0) | 143 (232) | 210 (398) | 23.6 (27.0) | 1313 |

`table.axm` against `table.html`, the same page written by hand with direct DOM updates and the same stylesheet. The hand-written page is a lower bound that does the minimum work for each button. It is **not** a comparison with React or another framework; none was measured.

- Each interaction is timed from click until forced style and layout. 20 samples after three warm-up runs; 8 for *Clear*. First paint is from 11 loads.
- *Heap* is the growth of the JavaScript heap from loading the rows, after collection. DOM memory is not included.

Reading the results:

- Interactions are close to the lower bound because layout dominates. In a separate profile of *Change every 10th* with 5,000 rows, script took 9 ms of 136 ms.
- Heap use is 3.6 to 4.9 times higher: each binding holds closures.
- First paint is 12 to 16 ms later: three more requests, and nothing is shown until script runs.

An earlier version of this benchmark reported updates six times slower than the lower bound. The hand-written page had been missing the stylesheet, so its layout was cheaper.

## Accessibility

`tests/browser/console.test.ts` runs axe-core 4.14.1 on four pages of the example application at two widths: no violations. Automated checks find only part of all accessibility problems, and no test with assistive technology has been done.

## Not measured

Startup on slow devices or networks, long sessions, applications with real designs, and any comparison with another framework or compiler.
