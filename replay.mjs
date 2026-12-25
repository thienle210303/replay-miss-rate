#!/usr/bin/env node
import { execFile, execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { changedLines, isTest, selectByCoverage, selectByFolder } from './lib/select.mjs'

const { values: opt } = parseArgs({
  options: {
    repo: { type: 'string' },
    count: { type: 'string', default: '50' },
    jobs: { type: 'string', default: '3' },
    workers: { type: 'string', default: '4' },
    src: { type: 'string', default: 'src' },
    since: { type: 'string' },
    projects: { type: 'string' },
    out: { type: 'string', default: 'results.json' },
  },
})
if (!opt.repo) throw new Error('usage: replay.mjs --repo <path> [--count 50] [--since <commit>]')

const repo = path.resolve(opt.repo)
const lib = path.join(import.meta.dirname, 'lib')
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'replay-')))
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 1 << 28 })
const isSource = (f) => f.startsWith(opt.src + '/') && /\.tsx?$/.test(f) && !/\.d\.ts$/.test(f) && !isTest(f)

function pickCommits() {
  const range = opt.since ? [`${opt.since}..HEAD`] : ['HEAD']
  const picked = []
  for (const sha of git(repo, 'log', '--no-merges', '--format=%h', ...range, '--', opt.src).trim().split('\n')) {
    const files = git(repo, 'show', '--no-renames', '--name-only', '--format=', sha).trim().split('\n')
    if (files.some(isSource) && files.some((f) => f.startsWith(opt.src + '/') && isTest(f))) picked.push(sha)
    if (picked.length === +opt.count) break
  }
  return picked
}

function vitest(dir, args, env = {}) {
  return new Promise((resolve, reject) => {
    const bin = path.join(dir, 'node_modules/vitest/vitest.mjs')
    execFile(
      process.execPath,
      [bin, ...args, '--config', '.replay.config.mjs'],
      { cwd: dir, env: { ...process.env, CI: '1', REPLAY_ROOT: dir, ...env }, maxBuffer: 1 << 28 },
      // a non-zero exit just means tests failed; callers check that output was produced
      (err, stdout, stderr) => (err?.killed ? reject(err) : resolve({ stdout, stderr }))
    )
  })
}

async function runTests(dir, files = [], env = {}) {
  const report = path.join(dir, '.replay-report.json')
  fs.rmSync(report, { force: true })
  const args = ['run', '--reporter', path.join(lib, 'reporter.mjs'), ...(files.length ? files : [opt.src + '/'])]
  const { stdout, stderr } = await vitest(dir, args, { REPLAY_REPORT: report, ...env })
  if (!fs.existsSync(report)) throw new Error(`vitest produced no report\n${stdout}\n${stderr}`)
  return JSON.parse(fs.readFileSync(report, 'utf8'))
}

const failures = (run) =>
  Object.entries(run.files).flatMap(([key, f]) => f.failed.map((name) => `${key}|${name}`))
const fileOf = (failure) => failure.split('|').slice(0, 2).join('|')

function makeWorktree(i) {
  const dir = path.join(tmp, `w${i}`)
  git(repo, 'worktree', 'add', '-q', '--detach', dir, 'HEAD')
  fs.symlinkSync(path.join(repo, 'node_modules'), path.join(dir, 'node_modules'))
  const only = opt.projects ? JSON.stringify(opt.projects.split(',')) : 'null'
  fs.writeFileSync(
    path.join(dir, '.replay.config.mjs'),
    `import base from './vitest.config.ts'
const only = ${only}
const setup = process.env.REPLAY_COVERAGE ? [${JSON.stringify(path.join(lib, 'record.mjs'))}] : []
const add = (t = {}) => ({ ...t, setupFiles: [...[t.setupFiles ?? []].flat(), ...setup] })
const projects = base.test?.projects
  ?.filter((p) => !only || (typeof p === 'object' && only.includes(p.test?.name)))
  .map((p) => (typeof p === 'object' ? { ...p, test: add(p.test) } : p))
export default {
  ...base,
  cacheDir: '.replay-cache',
  server: { ...base.server, fs: { strict: false } },
  test: {
    ...(projects ? base.test : add(base.test)),
    ...(projects && { projects }),
    coverage: { enabled: false },
    maxWorkers: ${+opt.workers},
  },
}
`
  )
  return dir
}

async function replay(dir, sha) {
  git(dir, 'reset', '-q', '--hard', sha)
  git(dir, 'clean', '-fdq', '-e', 'node_modules', '-e', '.replay*', '--', opt.src)
  const covDir = path.join(dir, '.replay-coverage')
  fs.rmSync(covDir, { recursive: true, force: true })
  fs.mkdirSync(covDir)

  // 1. Healthy commit: baseline result plus the coverage a selector would have on hand.
  const clean = await runTests(dir, [], { REPLAY_COVERAGE: covDir })
  const coverage = Object.fromEntries(
    fs.readdirSync(covDir).map((f) => JSON.parse(fs.readFileSync(path.join(covDir, f), 'utf8')))
  )
  const tests = Object.keys(clean.files)
  const unrecorded = tests.filter((t) => !coverage[t])

  // 2. Break it: put the source back to its parent version and keep the new tests.
  const touched = git(dir, 'diff', '--no-renames', '--name-only', `${sha}^`, sha).trim().split('\n').filter(isSource)
  const parentFiles = new Set(git(dir, 'ls-tree', '-r', '--name-only', `${sha}^`, '--', opt.src).split('\n'))
  const existing = touched.filter((f) => parentFiles.has(f))
  if (existing.length) git(dir, 'checkout', '-q', `${sha}^`, '--', ...existing)
  for (const f of touched) if (!parentFiles.has(f)) fs.rmSync(path.join(dir, f), { force: true })
  const diff = git(dir, 'diff', '-U0', '--no-renames', '--no-ext-diff', sha, '--', ...touched)

  // 3. Selectors choose before seeing any result.
  const readSource = (f) => git(dir, 'show', `${sha}:${f}`)
  const listed = await vitest(dir, ['list', '--filesOnly', '--json', '--changed', sha, opt.src + '/'])
  let related
  try {
    related = JSON.parse(listed.stdout.slice(listed.stdout.indexOf('[')))
  } catch {
    throw new Error(`could not read vitest list output\n${listed.stdout}\n${listed.stderr}`)
  }
  const selected = {
    folder: [...selectByFolder(tests, touched)],
    vitest: related.map((r) => `${r.projectName ?? ''}|${path.relative(dir, r.file)}`),
    // a test with no recording is always run
    coverage: [...new Set([...selectByCoverage(coverage, changedLines(diff), readSource), ...unrecorded])],
  }

  // 4. Truth: failures from the full suite that repeat on a second run and were not there before.
  const before = new Set(failures(clean))
  const first = failures(await runTests(dir)).filter((f) => !before.has(f))
  let truth = []
  if (first.length) {
    const again = await runTests(dir, [...new Set(first.map((f) => fileOf(f).split('|')[1]))])
    const repeated = new Set(failures(again))
    truth = first.filter((f) => repeated.has(f))
  }
  return {
    sha,
    subject: git(dir, 'log', '-1', '--format=%s', sha).trim(),
    touched,
    testMs: Object.fromEntries(tests.map((t) => [t, clean.files[t].ms])),
    cleanFailures: before.size,
    flaky: first.length - truth.length,
    unrecorded: unrecorded.length,
    truth,
    selected,
  }
}

const commits = pickCommits()
console.log(`replaying ${commits.length} commits`)
const results = []
const errors = []
const queue = [...commits]
const dirs = []
try {
  for (let i = 0; i < Math.min(+opt.jobs, commits.length); i++) dirs.push(makeWorktree(i))
  await Promise.all(
    dirs.map(async (dir) => {
      for (let sha; (sha = queue.shift()); ) {
        try {
          const r = await replay(dir, sha)
          results.push(r)
          const missed = Object.entries(r.selected).map(
            ([k, s]) => `${k} ${r.truth.filter((f) => !s.includes(fileOf(f))).length}`
          )
          console.log(`${results.length}/${commits.length} ${sha} failures ${r.truth.length} | missed: ${missed.join(', ')}`)
        } catch (e) {
          errors.push({ sha, error: String(e.message).slice(0, 2000) })
          console.error(`${sha} ERROR ${String(e.message).slice(0, 500)}`)
        }
        fs.writeFileSync(opt.out, JSON.stringify({ repo: path.basename(repo), commits, results, errors }))
      }
    })
  )
} finally {
  for (const dir of dirs) git(repo, 'worktree', 'remove', '--force', dir)
  fs.rmSync(tmp, { recursive: true, force: true })
}
