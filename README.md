# replay-miss-rate

[![test](https://github.com/thienle210303/replay-miss-rate/actions/workflows/test.yml/badge.svg)](https://github.com/thienle210303/replay-miss-rate/actions/workflows/test.yml)

**If your coding agent only runs some of the tests, how many real failures does it miss?**

This tool answers that with your repository's own history. It breaks past commits on purpose, then checks which ways of choosing tests would have noticed.

## The problem

A coding agent can make dozens of edits in the time a full test suite takes to run a few times. So after each edit, it has three options:

| Option | What goes wrong |
|---|---|
| Run every test | Safe, but slow and expensive to repeat after every edit |
| Run the tests that look related | Fast, but it can miss a break somewhere else and report success |
| Use a tool that selects tests | Could be both fast and safe, but how would you know? |

The dangerous case is the quiet one: the agent runs a few tests, sees green, and builds on broken code. Speed is easy to measure. **Missed failures are not, because nobody sees them.**

## How this repo tackles it

It measures the missed failures. For each past commit that changed both source and tests:

1. **Record.** Run the full suite on the healthy commit, noting which functions each test file executed.
2. **Break.** Undo the source change but keep the tests. This recreates a real bug or missing feature.
3. **Choose.** Each selector picks its test files before any result is known.
4. **Check.** Run the full suite. A failure counts only if it is new and happens twice.
5. **Score.** A real failure in a test file the selector left out is a **miss**.

It compares three selectors. The report also scores `nearby` with the commit's edited tests added:

| Selector | Test files it picks | Stands for |
|---|---|---|
| `nearby` | In the same folder as an edited file, or named after it | What a person or agent does by hand |
| `vitest` | Connected to an edited file through imports (`vitest --changed`) | The free built-in option |
| `coverage` | Ran an edited function the last time they were recorded | The idea being tested here |

`coverage` widens its choice when unsure. If an edit is outside any function it can identify, it picks every test that loaded the file.

## Results

50 commits each from two open-source projects, picked by a fixed rule: the newest that changed both source and tests.

**[Hono](https://github.com/honojs/hono): tests sit beside the code.** Undoing 46 of the 50 commits broke something, giving 233 failing tests.

| Selector | Failures missed | Commits with a miss | Share of test time |
|---|---|---|---|
| `nearby` | 39 (16.7%) | 7 of 46 | 6.9% |
| `nearby` + tests edited in the commit | 2 (0.9%) | 1 of 46 | 7.1% |
| `vitest` | 0 | 0 of 46 | 18.0% |
| `coverage` | 0 | 0 of 46 | 10.9% |

**[h3](https://github.com/h3js/h3): tests sit in a separate folder, around one shared core.** Undoing 47 of the 50 commits broke something, giving 389 failing tests.

| Selector | Failures missed | Commits with a miss | Share of test time |
|---|---|---|---|
| `nearby` | 173 (44.5%) | 34 of 47 | 1.2% |
| `nearby` + tests edited in the commit | 1 (0.3%) | 1 of 47 | 3.2% |
| `vitest` | 0 | 0 of 47 | 100% |
| `coverage` | 0 | 0 of 47 | 50.6% |

### What this shows

- **Going by folder and file name alone is risky.** It missed failures in both projects, and far more where tests live away from the code.
- **Also running the tests you just edited fixes nearly all of that.** This simple habit missed 3 of 622 failures, at the lowest cost of any safe-looking option.
- **Recorded coverage was cheaper than import tracing, with no misses from either.** In h3, every test imports the shared core, so `vitest` ran everything while `coverage` ran about half.

### What it doesn't show

**This is not proof that a smarter selector is worth it.** Only 35 of the 622 failures were in test files the commit hadn't edited, and those are the ones a smart selector exists to catch. Zero misses across 93 broken commits is encouraging, but it can't rule out a miss in a few percent of commits.

The missing evidence is bugs that break distant tests nobody touched. Planting small bugs in shared code is the obvious next experiment.

<details>
<summary>Data notes</summary>

- Hono at `4e045df8`, using `--since dd49396b --projects main,jsx-runtime-default,jsx-runtime-dom`. Its `build/` and `runtime-tests/` suites were left out. The first 46 commits were run with an earlier version of the harness, and their nearby selection was recomputed with the current rule.
- h3 at `238aa8a`, using `--tests test`. In 39 of its 50 commits, 1 to 4 tests already failed before the break, under today's installed dependencies or without a build. Those failures were ignored, as were 13 flaky ones.
- Two Hono commits made a test loop forever. Those count as failures.
- Vitest's own selection crashed on two Hono commits where undoing the change deleted a file. Those are scored as running everything.
- Full reports: [Hono](benchmarks/hono.md), [h3](benchmarks/h3.md). Raw data is beside them.

</details>

## Try it on your repo

You need Node 22.12 or later, Git, and a TypeScript project that uses Vitest, with its dependencies installed.

```bash
git clone https://github.com/thienle210303/replay-miss-rate.git && cd replay-miss-rate && npm install
```

```bash
node replay.mjs --repo ../your-repo --count 20
```

```bash
node report.mjs results.json
```

If a run is interrupted, use the same command again and it carries on from the last finished commit.

| Option | Default | Meaning |
|---|---|---|
| `--repo` | required | Path to the target repository |
| `--src` | `src` | Folder holding the source |
| `--tests` | same as `--src` | Folder holding the tests |
| `--count` | `50` | Number of commits, newest first |
| `--since`, `--until` | whole history, `HEAD` | Limit the commit range. Every commit is tested with the dependencies installed now, so avoid going back past big upgrades |
| `--projects` | all | Comma-separated Vitest project names to include |
| `--config` | the repo's own | Use a different Vitest config |
| `--jobs` | `3` | Commits replayed in parallel |
| `--workers` | `4` | Vitest workers per job |
| `--out` | `results.json` | Where to write results |

Replays happen in temporary Git worktrees that are removed afterwards, so your checkout isn't changed. The target's test code does run on your machine, so only use repositories you trust.

## Limits

- **Undoing a commit is a stand-in** for a mistake made while editing. Its failures often sit in tests edited by the same commit, which are easier to find. The report counts the others separately.
- **Coverage is fresh.** It is recorded right before each break. A real tool would often work from older recordings and could miss more.
- **Recording isn't free.** It needs a full suite run, and that cost isn't included in the test time shown.
- **Test time is a sum** of each file's own duration, not time on the clock.
- **Whole files only.** It doesn't select individual tests.
- **Not covered:** code run in child processes or worker threads, and type errors that only `tsc` catches.

## Contributing

The most useful contribution is a result from another repository, especially one that makes a selector look bad. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE)
