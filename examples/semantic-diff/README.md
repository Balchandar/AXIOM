# One change, two diffs

`before` and `after` are two versions of a small customer list. Two things happened between them:

- customer search was added
- the single source file was split into four

```sh
git diff --no-index examples/semantic-diff/before examples/semantic-diff/after
npm run axm -- diff examples/semantic-diff/before/app.axm examples/semantic-diff/after/app.axm
```

| | Reports |
|---|---|
| `git diff` | 131 changed lines in 4 files; 110 of them are identical lines that moved |
| `axm diff` | 4 changed declarations: 13 lines added, 1 removed |

## How to read this

- **The refactor makes the difference.** Without the file split, the Git diff would be about 20 lines and easy to review. The output of `axm diff` would be the same.
- **Git can help here too.** `git diff --color-moved` marks moved lines, which the default view does not.
- **Keep reading the code.** `axm diff` shows what changed, not whether it is right. It does not know why the change was made; that belongs in the commit message.
- **It compares structure.** Renaming a parameter counts as a change, although behaviour stays the same.

To run the result:

```sh
npm run axm -- dev examples/semantic-diff/after/app.axm --mock examples/semantic-diff/mock.json
```

## At the size of a large application

The picture in the main README uses the same feature inside a generated application, where 200 other files are each split in two. The application exists twice, in AXIOM and in TypeScript with React. `react/` holds the React version of the customer list.

```sh
node tooling/docs/large-change.ts /tmp/large       # creates two Git repositories
git -C /tmp/large/react diff --shortstat main feature
git -C /tmp/large/axiom diff --shortstat main feature

axm="$PWD/tooling/cli/axm.ts"
cd /tmp/large/axiom && node "$axm" diff main:app.axm feature:app.axm
```

| | Files | Lines added | Lines removed |
|---|---|---|---|
| React, `git diff` | 401 | 8,824 | 8,601 |
| React, the search feature alone | 1 | 24 | 1 |
| AXIOM, `git diff` | 401 | 4,415 | 4,401 |

`axm diff` reports 4 changed declarations: 13 lines added and 1 removed. The React code was written for this comparison in a common style; another style would give other line counts. `node tooling/docs/render-semantic-diff.ts` measures again and redraws the picture.
