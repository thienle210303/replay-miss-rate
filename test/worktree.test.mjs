import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { linkDependencies } from '../lib/worktree.mjs'

test('workspace links point at the worktree, other links at the installed copy', (t) => {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'link-')))
  t.after(() => fs.rmSync(tmp, { recursive: true }))
  const [repo, dir] = [path.join(tmp, 'repo'), path.join(tmp, 'tree')]
  for (const d of ['repo/node_modules/dep', 'repo/node_modules/@me', 'repo/packages/lib', 'tree/packages/lib'])
    fs.mkdirSync(path.join(tmp, d), { recursive: true })
  fs.symlinkSync('../../packages/lib', path.join(repo, 'node_modules/@me/lib'))
  linkDependencies(repo, dir, ['', 'packages/lib'])
  assert.equal(fs.realpathSync(path.join(dir, 'node_modules/@me/lib')), path.join(dir, 'packages/lib'))
  assert.equal(fs.realpathSync(path.join(dir, 'node_modules/dep')), path.join(repo, 'node_modules/dep'))
})
