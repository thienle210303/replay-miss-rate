import assert from 'node:assert/strict'
import test from 'node:test'
import { pickBugs, possibleBugs, sharedFiles } from '../lib/plant.mjs'

test('plants one edit per site and leaves types alone', () => {
  const source = `type Flag = true
export function f(a: number, on: false | string) {
  if (a < 1 && on) log(a)
  return a + 1
}
`
  const planted = possibleBugs('a.ts', source).map((b) => source.slice(0, b.start) + b.text + source.slice(b.end))
  const lines = planted.map((p) => p.split('\n').filter((l, i) => l !== source.split('\n')[i]).join())
  assert.deepEqual(lines, [
    '  if (!(a < 1 && on)) log(a)',
    '  if (a < 1 || on) log(a)',
    '  if (a <= 1 && on) log(a)',
    '  if (a < 1 && on) ;',
    '  return undefined',
    '  return a - 1',
  ])
})

test('shared files are counted by value imports from distinct files', () => {
  const sources = {
    'src/core.ts': '',
    'src/types.ts': '',
    'src/u/index.ts': `import { x } from '../core'\nimport { y } from '../core.ts'`,
    'src/a.ts': `import { x } from './core.js'\nimport type { T } from './types'\nexport * from './u'`,
    'src/b.ts': `import './u'\nimport type { T } from './types'`,
  }
  assert.deepEqual(sharedFiles(sources, 2), ['src/core.ts', 'src/u/index.ts'])
})

test('the same seed picks the same bugs, taking turns between files', () => {
  const sources = { 'a.ts': 'f(1 + 2 + 3 + 4 + 5)', 'b.ts': 'g(1 < 2)' }
  const pick = (seed) => pickBugs(sources, ['a.ts', 'b.ts'], 4, seed).map((b) => b.id)
  assert.deepEqual(pick(1), pick(1))
  assert.equal(new Set(pick(1)).size, 4)
  assert.deepEqual(new Set(pick(1).slice(0, 2).map((id) => id.split(':')[0])), new Set(['a.ts', 'b.ts']))
})
