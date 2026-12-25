# replay-miss-rate

Coding agents edit code faster than a full test suite can check it, so it is tempting to run only the tests that matter. This tool measures what that costs: **how many real failures would each way of choosing tests have missed?**

It replays past commits from a TypeScript repository that uses Vitest, and compares three selectors against the full suite.

> **Status:** early experiment. The first 50-commit replay, on [Hono](https://github.com/honojs/hono), is in progress. No results are published yet.

## How it works

For each past commit that changed both source and tests:

1. Run the full suite on the commit, recording which functions each test file executed.
2. Undo the source change but keep the tests, which recreates a real breakage.
3. Ask each selector which test files to run, before it can see any result.
4. Run the full suite again. A failure counts only if it is new and happens twice.
5. Any counted failure in a test file the selector left out is a **miss**.

| Selector | Test files it picks |
|---|---|
| `folder` | Those in the same folder as an edited file |
| `vitest` | Those linked to an edited file by imports (`vitest --changed`) |
| `coverage` | Those that executed an edited function. If the function can't be identified, every test that loaded the file |

## Usage

Requires Node 22.12 or later, Git, and a target repository with its dependencies installed and a `vitest.config.ts` at its root.

```bash
npm install
```

```bash
node replay.mjs --repo ../hono --since <commit> --count 50
```

```bash
node report.mjs results.json
```

| Option | Default | Meaning |
|---|---|---|
| `--repo` | required | Path to the target repository |
| `--since` | whole history | Only use commits after this one. Pick the last commit that changed the lockfile, because every replay shares the currently installed dependencies |
| `--count` | `50` | Number of commits, newest first |
| `--src` | `src` | Folder holding source and tests |
| `--projects` | all | Comma-separated Vitest project names to include |
| `--jobs` | `3` | Commits replayed in parallel |
| `--workers` | `4` | Vitest workers per job |
| `--out` | `results.json` | Where to write results |

Replays run in temporary Git worktrees, which are removed afterwards. Your checkout is not modified. The target's test code does run on your machine, so only use repositories you trust.

## Limits

- Undoing a commit is a stand-in for a mistake made while editing. Its failures often sit in tests edited in the same commit, which are easier to find.
- Coverage is recorded just before each breakage. A real tool would often work from older recordings and could miss more.
- Selection is per test file, not per individual test.
- Code run in child processes or worker threads is not recorded.
- Type errors that only `tsc` would catch are not counted.

## Development

```bash
npm test
```

## License

[MIT](LICENSE)
