# How the pull request picture was measured

The picture in the main README shows one large pull request twice: in ordinary code and in AXIOM. Both apps have 200 generated features and one customer list, taken from this folder.

| | |
|---|---|
| The change | customer search is added, and 200 other files are each split in two |
| The mistakes | a script adds the same four to both versions |
| Ordinary code | TypeScript with React 19, checked with `tsc --strict` |
| AXIOM | `.axm` source, checked with `axm check` |

| Result | Files changed | Lines added | Lines removed | Errors reported |
|---|---|---|---|---|
| Ordinary code | 401 | 8,830 | 8,606 | 0 |
| AXIOM | 401 | 4,628 | 4,404 | 4 |

No linter ran on the ordinary code. Common lint rules can report the missing label, for example. The line counts depend on coding style and are not a claim about either side.

```sh
node tooling/docs/render-unread-change.ts    # repeats the test and redraws the picture
```

To run the AXIOM customer list with its search:

```sh
npm run axm -- dev examples/customer-search/axiom/after/app.axm --mock examples/customer-search/mock.json
```
