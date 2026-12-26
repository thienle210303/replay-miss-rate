import assert from 'node:assert/strict'
import test from 'node:test'
import { changedLines, enclosingFunctions, selectByCoverage, selectByName, selectNearby, selectOutdated } from '../lib/select.mjs'

const source = `const LIMIT = 1
export const outer = (a) => {
  return [a].map((x) => {
    return x + LIMIT
  })
}
class Box {
  #size = 0
  constructor() {
    this.#size = 1
  }
  get size() {
    return this.#size
  }
  #grow() {
    this.#size++
  }
}
`

test('maps lines to the innermost named function', () => {
  const at = (...lines) => enclosingFunctions(source, 'a.ts', lines.map((l) => [l, l]))
  assert.deepEqual(at(1, 4, 10, 13, 16), [null, 'outer', 'Box', 'get size', '#grow'])
  assert.deepEqual(enclosingFunctions(source, 'a.ts', [[4, 10]]), [null])
})

test('parses edits, insertions, and added files', () => {
  const diff = `--- a/src/a.ts\n+++ b/src/a.ts\n@@ -4 +4 @@\n@@ -9,0 +10,2 @@\n--- /dev/null\n+++ b/src/b.ts\n@@ -0,0 +1 @@\n`
  assert.deepEqual(changedLines(diff), { 'src/a.ts': [[4, 4], [9, 10]], 'src/b.ts': null })
})

test('coverage selection narrows by function and widens when unsure', () => {
  const coverage = {
    '|calls.test.ts': { 'a.ts': { outer: true, Box: false } },
    '|loads.test.ts': { 'a.ts': { outer: false, Box: false } },
    '|other.test.ts': { 'b.ts': { outer: true } },
  }
  const pick = (line, src = source) => [...selectByCoverage(coverage, { 'a.ts': [[line, line]] }, () => src)]
  assert.deepEqual(pick(4), ['|calls.test.ts'])
  assert.deepEqual(pick(1), ['|calls.test.ts', '|loads.test.ts'])
  assert.deepEqual(pick(16), ['|calls.test.ts', '|loads.test.ts']) // '#grow' was never recorded
})

test('nearby selection matches siblings and same-named tests', () => {
  const tests = ['p|src/a/x.test.ts', 'p|src/b/y.test.ts', 'p|test/Z.extra.test.ts', 'p|test/index.test.ts']
  const pick = (...files) => [...selectNearby(tests, files)]
  assert.deepEqual(pick('src/a/x.ts'), [tests[0]])
  assert.deepEqual(pick('src/core/Z.ts'), [tests[2]])
  assert.deepEqual(pick('src/core/index.ts'), [])
})

test('name search finds whole-word mentions of the edited function', () => {
  const tests = { 'a.test.ts': 'outer(1)', 'b.test.ts': 'outerMost(1)', 'c.test.ts': 'box.size' }
  const pick = (line) =>
    [...selectByName(Object.keys(tests).map((t) => `|${t}`), { 'a.ts': [[line, line]] }, () => source, (t) => tests[t])]
  assert.deepEqual(pick(4), ['|a.test.ts'])
  assert.deepEqual(pick(13), ['|c.test.ts'])
  assert.deepEqual(pick(1), [])
})

test('an old recording adds edited tests, and everything for a file it never saw', () => {
  const tests = ['|a.test.ts', '|b.test.ts']
  const coverage = { '|a.test.ts': { 'a.ts': { f: true } } }
  const pick = (file) => [...selectOutdated(tests, coverage, [file], new Set(['b.test.ts']))]
  assert.deepEqual(pick('a.ts'), ['|b.test.ts'])
  assert.deepEqual(pick('new.ts'), tests)
})
