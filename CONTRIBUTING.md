# Contributing

Results that make a selector look bad are as welcome as results that make it look good.

## Good first contributions

- **Benchmark another repository.** Open a [benchmark issue](../../issues/new?template=benchmark.yml) with the output of `report.mjs`.
- **Explain a miss.** Pick one from a report and work out why the selector left that test out.
- **Add a selector.** It receives the edited lines and the recorded coverage, and returns test files. See `lib/select.mjs`, then add it to `selected` in `replay.mjs`.

## Rules for a fair benchmark

1. Choose commits by a fixed rule, never by hand.
2. Selectors choose before any failure is known.
3. Report every error, hang and discarded flaky failure.
4. Don't tune a selector on the commits used to report its score.

## Development

```bash
npm install
```

```bash
npm test
```

Pull requests that change selection logic should include a test in `test/`.
