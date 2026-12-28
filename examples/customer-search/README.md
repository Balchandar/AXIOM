# How the picture in the main README was made

The picture shows one pull request twice: as code and as AXIOM definitions. Both apps have 200 generated features and one customer list, taken from this folder. A script made the change, not an AI agent.

| | |
|---|---|
| The change | customer search is added, the city is removed, and 200 other files are each split in two |
| Code | TypeScript with React 19 |
| Definitions | `.axm` source |

| | Files | Lines added | Lines removed |
|---|---|---|---|
| Code, `git diff` | 401 | 8,824 | 8,604 |
| AXIOM, `git diff` | 401 | 4,615 | 4,404 |
| AXIOM, `axm diff` | 7 declarations | 13 | 4 |

The large numbers come from splitting files. `axm diff` leaves out the 1,400 declarations that only moved. The picture counts 8 definitions because it counts the members of a `state` or `record` separately. Without the file splitting, the change is small in both languages.

```sh
node tooling/docs/render-definitions.ts    # measures again and redraws the picture
npm run axm -- diff examples/customer-search/axiom/before/app.axm examples/customer-search/axiom/after/app.axm
npm run axm -- dev examples/customer-search/axiom/after/app.axm --mock examples/customer-search/mock.json
```
