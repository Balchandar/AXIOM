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
| `git diff` | 130 changed lines in 4 files; 110 of them are identical lines that moved |
| `axm diff` | 6 parts added, 1 changed |

## How to read this

- **The refactor makes the difference.** Without the file split, the Git diff would be about 20 lines and easy to review. The semantic diff would be the same.
- **Git can help here too.** `git diff --color-moved` marks moved lines, which the default view does not.
- **Keep reading the code.** `axm diff` says which parts changed, not whether the change is right. It does not know why the change was made; that belongs in the commit message.
- **It compares structure.** Renaming a parameter counts as a change, although behaviour stays the same.

To run the result:

```sh
npm run axm -- dev examples/semantic-diff/after/app.axm --mock examples/semantic-diff/mock.json
```

## At the size of a large application

The picture in the main README uses the same feature inside a generated application, where 200 other files are each split in two:

```sh
node tooling/docs/large-change.ts /tmp/large
git diff --no-index --shortstat /tmp/large/before /tmp/large/after
npm run axm -- diff /tmp/large/before/app.axm /tmp/large/after/app.axm
```

`node tooling/docs/render-semantic-diff.ts` measures it again and redraws the picture.
