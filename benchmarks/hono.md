# Replay of 50 commits from hono

- replayed without error: 50
- undoing the change broke at least one test: 46 commits, 233 failing tests
- of those failures, in test files the commit did not edit: 34
- commits where a test hung: 2
- flaky failures discarded: 0
- commits with failures before the change was undone (ignored): 0
- commits where vitest's own selection crashed, so it ran everything: 2

| Selector | Failing tests missed | Missed in unedited test files | Commits with a miss | Broken commits it called safe | Share of test time |
|---|---|---|---|---|---|
| nearby | 39 of 233 (16.7%) | 2 of 34 | 7 of 46 | 1 of 46 | 6.9% |
| nearby + edited tests | 2 of 233 (0.9%) | 2 of 34 | 1 of 46 | 1 of 46 | 7.1% |
| vitest | 0 of 233 (0.0%) | 0 of 34 | 0 of 46 | 0 of 46 | 18.0% |
| coverage | 0 of 233 (0.0%) | 0 of 34 | 0 of 46 | 0 of 46 | 10.9% |

## Misses

- 05239fd2 nearby: src/router/trie-router/router.test.ts (changed src/utils/url.ts)
- 05239fd2 nearby + edited tests: src/router/trie-router/router.test.ts (changed src/utils/url.ts)
- 9ead0de6 nearby: src/hono.test.ts (changed src/router/linear-router/router.ts, src/router/pattern-router/router.ts, src/router/reg-exp-router/router.ts, src/router/trie-router/router.ts, src/router/utils.ts)
- 03358245 nearby: src/hono.test.ts (changed src/router/pattern-router/router.ts, src/router/reg-exp-router/node.ts)
- 3df015d5 nearby: src/hono.test.ts (changed src/router/pattern-router/router.ts, src/router/reg-exp-router/node.ts)
- 01e7ba0f nearby: src/jsx/index.test.tsx, src/validator/validator.test.ts, src/helper/factory/define-handler.test.ts, src/middleware/combine/index.test.ts, src/middleware/jwk/index.test.ts, src/middleware/jwt/index.test.ts, src/middleware/mount/index.test.ts (changed src/compose.ts, src/context.ts, src/context/constants.ts, src/helper/dev/index.ts, src/hono-base.ts, src/middleware/method-not-allowed/index.ts, src/types.ts)
- 83cd3808 nearby: src/helper/cookie/index.test.ts, src/middleware/jwt/index.test.ts (changed src/utils/cookie.ts)
- 0c91d4e7 nearby: src/router/trie-router/router.test.ts, src/middleware/combine/index.test.ts (changed src/utils/url.ts)
