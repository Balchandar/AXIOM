# Customer search in React and AXIOM

The same small app before and after one feature: a search box above a customer list. Rows can be selected, and a selection survives a search.

```sh
git diff --no-index examples/customer-search/react/before examples/customer-search/react/after
git diff --no-index examples/customer-search/axiom/before examples/customer-search/axiom/after
```

| | Lines added | Lines removed |
|---|---|---|
| React with TypeScript | 24 | 1 |
| AXIOM | 15 | 1 |

These counts describe this example only. Both versions were written for the comparison, in a common style for each language, and include blank lines.

To run the AXIOM version:

```sh
npm run axm -- dev examples/customer-search/axiom/after/app.axm --mock examples/customer-search/mock.json
```

`node tooling/docs/render-feature-diff.ts` runs Git on both versions and redraws the picture in the main README.
