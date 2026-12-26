# replay-miss-rate

[![test](https://github.com/thienle210303/replay-miss-rate/actions/workflows/test.yml/badge.svg)](https://github.com/thienle210303/replay-miss-rate/actions/workflows/test.yml)

**If your coding agent only runs some of the tests, how many real failures does it miss?**

This tool answers that on your own repository. It breaks working code on purpose, by undoing past commits or planting small bugs, then checks which ways of choosing tests would have noticed.

## The problem

A coding agent can make dozens of edits in the time a full test suite takes to run a few times. So after each edit, it has three options:

| Option | What goes wrong |
|---|---|
| Run every test | Safe, but slow and expensive to repeat after every edit |
| Run the tests that look related | Fast, but it can miss a break somewhere else and report success |
| Use a tool that selects tests | Could be both fast and safe, but how would you know? |

The dangerous case is the quiet one: the agent runs a few tests, sees green, and builds on broken code. Speed is easy to measure. **Missed failures are not, because nobody sees them.**

## How this repo tackles it

It measures the missed failures:

1. **Record.** Run the full suite on healthy code, noting which functions each test file executed.
2. **Break.** There are two ways:
   - *Undo a commit* that changed both source and tests, but keep its tests. This recreates a real bug or missing feature.
   - *Plant a bug* (`--plant`): one small edit in shared code, such as flipping a condition or dropping a call. No test is edited, so nothing hints at what to run.
3. **Choose.** Each selector picks its test files before any result is known.
4. **Check.** Run the full suite. A failure counts only if it is new and happens twice.
5. **Score.** A real failure in a test file the selector left out is a **miss**.

It compares four selectors. For undone commits, the report also scores `nearby` with the commit's edited tests added:

| Selector | Test files it picks | Stands for |
|---|---|---|
| `nearby` | In the same folder as an edited file, or named after it | What a person or agent does by hand |
| `nearby + name search` | The above, plus any that mention the edited function's name | A more careful agent |
| `vitest` | Connected to an edited file through imports (`vitest --changed`) | The free built-in option |
| `coverage` | Ran an edited function the last time they were recorded | The idea being tested here |

`coverage` widens its choice when unsure. If an edit is outside any function it can identify, it picks every test that loaded the file.

## Results

### Planted bugs: does it notice at all?

100 small bugs in each of three open-source projects, planted in source files that at least 3 others import. The number that matters is **bugs called safe**: something broke, but every test the selector picked still passed.

**[h3](https://github.com/h3js/h3): tests sit in a separate folder.** 86 of the 100 bugs broke a test.

| Selector | Broken bugs called safe | Bugs with any missed failure | Share of test time |
|---|---|---|---|
| `nearby` | **45 of 86** (23 with no test picked) | 79 | 0.9% |
| `nearby + name search` | **21 of 86** (6 with no test picked) | 66 | 9.0% |
| `vitest` | 0 of 86 | 1 | 66.7% |
| `coverage` | 0 of 86 | 1 | 22.0% |

**[Hono](https://github.com/honojs/hono): tests sit beside the code.** 88 of the 100 bugs broke a test.

| Selector | Broken bugs called safe | Bugs with any missed failure | Share of test time |
|---|---|---|---|
| `nearby` | 4 of 88 | 54 | 7.9% |
| `nearby + name search` | 3 of 88 | 45 | 17.9% |
| `vitest` | 0 of 88 | 0 | 42.5% |
| `coverage` | 0 of 88 | 0 | 18.4% |

**[Vue core](https://github.com/vuejs/core): many packages, each with its own test folder.** 82 of the 100 bugs broke a test.

| Selector | Broken bugs called safe | Bugs with any missed failure | Share of test time |
|---|---|---|---|
| `nearby` | **41 of 82** (30 with no test picked) | 68 | 0.4% |
| `nearby + name search` | **34 of 82** (21 with no test picked) | 64 | 5.2% |
| `vitest` | 0 of 82 | 0 | 56.6% |
| `coverage` | 0 of 82 | 0 | 25.3% |

### Old recordings: does `coverage` survive them?

A real tool can't record the whole suite before every edit. So the same bugs were scored again using recordings made on older versions of each project. Each cell shows broken bugs called safe, then bugs with any missed failure, then share of test time.

| Recording made | h3 | h3, edited tests re-recorded | Hono | Hono, edited tests re-recorded |
|---|---|---|---|---|
| just before | 0 / 1 / 22% | | 0 / 0 / 18% | |
| 1 day earlier | 1 / 2 / 22% | 0 / 1 / 22% | 0 / 0 / 18% | 0 / 0 / 18% |
| 7 days earlier | 1 / 2 / 25% | 0 / 1 / 24% | 0 / 1 / 18% | 0 / 0 / 18% |
| 14 days earlier | 2 / 7 / 27% | 0 / 1 / 24% | 0 / 1 / 18% | 0 / 0 / 18% |
| 56 days earlier | 2 / 7 / 28% | 0 / 1 / 24% | 0 / 12 / 22% | 0 / 0 / 19% |
| 90 days earlier | 2 / 15 / 31% | 0 / 1 / 23% | 0 / 11 / 22% | 0 / 0 / 19% |

**Every extra miss was in a test file edited after the recording.** Changes to the source code alone caused none. So the fix is to record a test file again when it's edited, which is when it would be run anyway.

That fix was found by looking at the misses in h3 and Hono, so Vue core was used to test it without changing anything:

| Recording made | Vue core | Vue core, edited tests re-recorded |
|---|---|---|
| just before | 0 / 0 / 25% | |
| 1 day earlier | 0 / 0 / 25% | 0 / 0 / 25% |
| 7 days earlier | 0 / 6 / 27% | 0 / 0 / 27% |
| 14 days earlier | 0 / 6 / 28% | 0 / 0 / 27% |
| 56 days earlier | 0 / 16 / 32% | 0 / 0 / 27% |
| 90 days earlier | 0 / 24 / 32% | 0 / 0 / 27% |

It held, and again every extra miss was in an edited test file. Simply running all edited tests every time also removed the misses, but cost far more: 41% to 58% of test time after 14 days.

### What recording costs

The full suite, timed 5 times each way, taking turns:

| Project | Normal | While recording | Extra | Recording size |
|---|---|---|---|---|
| Vue core | 9.9 s | 11.3 s | 14% | 5.1 MB |
| Hono | 7.4 s | 8.2 s | 11% | 5.0 MB |
| h3 | 5.3 s | 6.0 s | 13% | 4.7 MB |

**These suites are already fast.** Skipping three quarters of a 10-second run saves seconds. The saving would matter for suites that take minutes, and none of those have been tested here.

### Undone commits: real changes from history

The newest 50 commits in each project that changed both source and tests. Undoing them broke something in 46 Hono commits (233 failing tests) and 47 h3 commits (389).

| Selector | Hono failures missed | h3 failures missed | Share of test time (Hono / h3) |
|---|---|---|---|
| `nearby` | 39 (16.7%) | 173 (44.5%) | 6.9% / 1.2% |
| `nearby` + tests edited in the commit | 2 (0.9%) | 1 (0.3%) | 7.1% / 3.2% |
| `vitest` | 0 | 0 | 18.0% / 72.4% |
| `coverage` | 0 | 0 | 10.9% / 50.6% |

### What this shows

- **Guessing by name is risky when tests live away from the code.** In h3 and Vue it called about half of the broken bugs safe. Searching for the function name still left a quarter in h3 and two fifths in Vue.
- **When tests sit beside the code, guessing is usually enough to notice.** In Hono it called 4 of 88 safe, though it often saw only part of the damage.
- **Running the tests you just edited helps only if you edited the right ones.** That nearly closed the gap for past commits, but a bug in shared code comes with no such hint.
- **Vitest's free `--changed` option noticed every broken bug.** Use it if you don't already.
- **Recorded coverage noticed them all too, for a third to under half of Vitest's test time.** That saving is what a smarter selector has to offer.
- **Recordings stay useful for months** if edited test files are recorded again, and recording adds 11% to 14% to a run.

### What it doesn't show

- **It doesn't show time saved on the clock.** Test time is added up across files, and the suites here take 10 seconds or less.
- **Three projects aren't enough to generalise.** All are well-tested libraries with fast unit tests, not apps with slow ones.
- **Noticing all 256 broken bugs doesn't mean never missing one.** The true rate could still be about 1%.
- **Planted bugs aren't agent mistakes.** They are small, random, and only in shared code.

<details>
<summary>Data notes</summary>

- Planted bugs used `--plant --count 100`, with the default seed and `--shared-by`, on the same commits and test folders as below. `nearby + name search` was added after the runs and scored from their recorded data.
- Recording ages count back from the tested commit's date. The oldest spans 119 commits in h3, 253 in Hono and 205 in Vue core.
- Timings come from one shared, busy Mac, using medians. One of h3's five rounds was disrupted and went the other way.
- Vue core at `2f58b137`, using `--src packages --projects unit,unit-gc,unit-jsdom`, so without its browser tests. It was chosen before any score was known: active, well known, not a web server, and with tests outside the source folder. Files imported only through package names, not relative paths, don't count as shared.
- Re-recording edited tests is scored slightly optimistically: those tests use a recording from the tested commit, not from the moment they were edited.
- The one failure `vitest` and `coverage` missed in h3 was a bundle-size check: the planted bug made the code slightly longer. It reads the source through a bundler, not an import.
- When a bug makes tests time out, the file may be cut off and counted as one failure, so failure counts can vary between runs.
- In h3, 13 flaky failures were discarded, and 21 bugs were scored in a worktree where one test already failed. That test's failures were ignored.
- **Correction:** the first published h3 result said `vitest` ran 100% of test time. This tool's own config file was making Vitest rerun everything. The selection was recomputed for all 100 commits: h3 is 72.4%, Hono didn't change, and no misses appeared.
- Undone commits, Hono at `4e045df8`, using `--since dd49396b --projects main,jsx-runtime-default,jsx-runtime-dom`. Its `build/` and `runtime-tests/` suites were left out. The first 46 commits were run with an earlier version of the harness, and their nearby selection was recomputed with the current rule.
- Undone commits, h3 at `238aa8a`, using `--tests test`. In 39 of its 50 commits, 1 to 4 tests already failed before the break, under today's installed dependencies or without a build. Those failures were ignored, as were 13 flaky ones.
- Two Hono commits made a test loop forever. Those count as failures.
- Vitest's own selection crashed on two Hono commits where undoing the change deleted a file. Those are scored as running everything.
- Full reports: planted bugs in [Hono](benchmarks/hono-planted.md), [h3](benchmarks/h3-planted.md) and [Vue core](benchmarks/vue-planted.md), undone commits in [Hono](benchmarks/hono.md) and [h3](benchmarks/h3.md). Raw data is beside them.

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

To plant bugs instead of undoing commits:

```bash
node replay.mjs --repo ../your-repo --plant --count 20 --out planted.json
```

```bash
node report.mjs planted.json
```

If a run is interrupted, use the same command again and it carries on from the last finished commit.

| Option | Default | Meaning |
|---|---|---|
| `--repo` | required | Path to the target repository |
| `--src` | `src` | Folder holding the source |
| `--tests` | same as `--src` | Folder holding the tests |
| `--count` | `50` | Number of commits, newest first, or of bugs to plant |
| `--plant` | off | Plant bugs in the `--until` commit instead of undoing commits |
| `--shared-by` | `3` | Plant only in files imported by at least this many others |
| `--seed` | `1` | Change it to plant a different set of bugs |
| `--ages` | none | With `--plant`, also score recordings this many days old, such as `1,7,30`. Can be added to a finished run |
| `--time` | none | Only time the full suite with and without recording, this many times each |
| `--since`, `--until` | whole history, `HEAD` | Limit the commit range. Every commit is tested with the dependencies installed now, so avoid going back past big upgrades |
| `--projects` | all | Comma-separated Vitest project names to include |
| `--config` | the repo's own | Use a different Vitest config |
| `--jobs` | `3` | Commits replayed in parallel |
| `--workers` | `4` | Vitest workers per job |
| `--out` | `results.json` | Where to write results |

Replays happen in temporary Git worktrees that are removed afterwards, so your checkout isn't changed. The target's test code does run on your machine, so only use repositories you trust.

## Limits

- **Both kinds of break are stand-ins** for a mistake made while editing. An undone commit's failures often sit in tests it edited, which are easier to find, so the report counts the others separately.
- **Coverage is fresh unless you use `--ages`.** Old recordings were tested only with planted bugs, on one snapshot of each project. Only one planted bug was in a file newer than the recording.
- **Recording isn't free.** It needs a full suite run and makes tests 11% to 14% slower. That cost isn't included in the test time shown.
- **Test time is a sum** of each file's own duration, not time on the clock.
- **Whole files only.** It doesn't select individual tests.
- **Not covered:** code run in child processes or worker threads, and type errors that only `tsc` catches.

## Contributing

The most useful contribution is a result from another repository, especially one that makes a selector look bad. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE)
