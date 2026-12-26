#!/usr/bin/env node
import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { pickBugs, sharedFiles } from './lib/plant.mjs'
import { changedLines, isTest, selectByCoverage, selectByName, selectNearby, selectOutdated } from './lib/select.mjs'
import { linkDependencies } from './lib/worktree.mjs'

const { values: opt } = parseArgs({
  options: {
    repo: { type: 'string' },
    src: { type: 'string', default: 'src' },
    tests: { type: 'string' },
    since: { type: 'string' },
    until: { type: 'string', default: 'HEAD' },
    count: { type: 'string', default: '50' },
    plant: { type: 'boolean', default: false },
    'shared-by': { type: 'string', default: '3' },
    seed: { type: 'string', default: '1' },
    ages: { type: 'string' },
    time: { type: 'string' },
    config: { type: 'string' },
    projects: { type: 'string' },
    jobs: { type: 'string', default: '3' },
    workers: { type: 'string', default: '4' },
    out: { type: 'string', default: 'results.json' },
  },
})
if (!opt.repo) throw new Error('usage: replay.mjs --repo <path> [--since <commit>] [--count 50] [--plant]')

if (opt.ages && !opt.plant) throw new Error('--ages only works with --plant')

const repo = fs.realpathSync(opt.repo)
const srcDir = opt.src.replace(/\/$/, '') + '/'
const testDir = (opt.tests ?? opt.src).replace(/\/$/, '') + '/'
const lib = path.join(import.meta.dirname, 'lib')
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'replay-')))
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 1 << 28 })
const isSource = (f) => f.startsWith(srcDir) && /\.tsx?$/.test(f) && !/\.d\.ts$/.test(f) && !isTest(f)

function pickCommits() {
  const range = opt.since ? `${opt.since}..${opt.until}` : opt.until
  const picked = []
  for (const sha of git(repo, 'log', '--no-merges', '--format=%h', range, '--', srcDir).trim().split('\n')) {
    if (!sha) break
    const files = git(repo, 'show', '--no-renames', '--name-only', '--format=', sha).trim().split('\n')
    if (files.some(isSource) && files.some((f) => f.startsWith(testDir) && isTest(f))) picked.push(sha)
    if (picked.length === +opt.count) break
  }
  return picked
}

/** Bugs for shared source files, chosen without looking at any test result or recording. */
function plantBugs() {
  const files = git(repo, 'ls-tree', '-r', '--name-only', opt.until, '--', srcDir).trim().split('\n').filter(isSource)
  const sources = Object.fromEntries(files.map((f) => [f, git(repo, 'show', `${opt.until}:${f}`)]))
  return pickBugs(sources, sharedFiles(sources, +opt['shared-by']), +opt.count, +opt.seed)
}

// Vitest selects every test when it sees a changed config, and to Git the harness's own config is a new file
const ignoreFile = path.join(tmp, 'ignore')
fs.writeFileSync(ignoreFile, '.replay*\n')
const hideOwnFiles = { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.excludesFile', GIT_CONFIG_VALUE_0: ignoreFile }

const running = new Set()
const killGroup = (child) => {
  try {
    process.kill(-child.pid, 'SIGKILL')
  } catch {} // already gone
}

function vitest(dir, args, env, limitMs) {
  return new Promise((resolve, reject) => {
    const bin = path.join(dir, 'node_modules/vitest/vitest.mjs')
    const child = spawn(process.execPath, [bin, ...args, '--config', '.replay.config.mjs'], {
      cwd: dir,
      env: { ...process.env, CI: '1', REPLAY_ROOT: dir, ...env },
      detached: true, // own process group, so a hung worker can be killed with its parent
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    running.add(child)
    let stdout = ''
    let stderr = ''
    let timedOut = false
    child.stdout.on('data', (d) => (stdout += d))
    child.stderr.on('data', (d) => (stderr += d))
    const timer = setTimeout(() => {
      timedOut = true
      killGroup(child)
    }, limitMs)
    child.on('error', reject)
    // a non-zero exit just means tests failed; callers check that output was produced
    child.on('close', () => {
      clearTimeout(timer)
      running.delete(child)
      resolve({ stdout, stderr, timedOut })
    })
  })
}

/** Run test files to completion. Files still running at the time limit are recorded as hung. */
async function runTests(dir, files, limitMs, env = {}) {
  const report = path.join(dir, '.replay-report.json')
  const all = {}
  for (let filters = files; ; ) {
    fs.rmSync(report, { force: true })
    const args = ['run', '--reporter', path.join(lib, 'reporter.mjs'), ...filters]
    const { stdout, stderr, timedOut } = await vitest(dir, args, { REPLAY_REPORT: report, ...env }, limitMs)
    if (!fs.existsSync(report)) throw new Error(`vitest produced no report\n${stdout}\n${stderr}`)
    const run = JSON.parse(fs.readFileSync(report, 'utf8'))
    if (!run.done && !timedOut) throw new Error(`vitest stopped early\n${stdout}\n${stderr}`)
    const waiting = []
    let settled = 0
    for (const [key, file] of Object.entries(run.files)) {
      if (all[key]) continue
      if (file.state === 'queued') {
        waiting.push(key.split('|')[1])
        continue
      }
      if (file.state === 'started') file.failed = ['<hung>']
      all[key] = file
      settled++
    }
    if (run.done || !waiting.length) return all
    if (!settled) throw new Error('no test file finished within the time limit')
    // hung files blocked the workers, so give the ones that never started their own run
    filters = [...new Set(waiting)]
  }
}

const failures = (files) =>
  Object.entries(files).flatMap(([key, f]) => f.failed.map((name) => `${key}|${name}`))
const fileOf = (failure) => failure.split('|').slice(0, 2).join('|')

function makeWorktree(i) {
  const dir = path.join(tmp, `w${i}`)
  git(repo, 'worktree', 'add', '-q', '--detach', dir, opt.until)
  const packageDirs = git(repo, 'ls-files', '--', 'package.json', '**/package.json').trim().split('\n')
  linkDependencies(repo, dir, packageDirs.map((f) => path.dirname(f)))
  const only = opt.projects ? JSON.stringify(opt.projects.split(',')) : 'null'
  const base = opt.config
    ? path.resolve(opt.config)
    : './' + (fs.readdirSync(dir).find((f) => /^vitest\.config\.[cm]?[jt]s$/.test(f)) ?? 'vitest.config.ts')
  fs.writeFileSync(
    path.join(dir, '.replay.config.mjs'),
    `import base from ${JSON.stringify(base)}
const only = ${only}
const setup = process.env.REPLAY_COVERAGE ? [${JSON.stringify(path.join(lib, 'record.mjs'))}] : []
const add = (t = {}) => ({ ...t, isolate: true, setupFiles: [...[t.setupFiles ?? []].flat(), ...setup] })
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
    typecheck: { enabled: false },
    maxWorkers: ${+opt.workers},
  },
}
`
  )
  return dir
}

/** Healthy run: baseline result plus the coverage a selector would have on hand. */
async function record(dir, sha) {
  git(dir, 'reset', '-q', '--hard', sha)
  git(dir, 'clean', '-fdq', '--', srcDir, testDir)
  const covDir = path.join(dir, '.replay-coverage')
  fs.rmSync(covDir, { recursive: true, force: true })
  fs.mkdirSync(covDir)

  const started = Date.now()
  const clean = await runTests(dir, [testDir], 15 * 60_000, { REPLAY_COVERAGE: covDir })
  // broken code can loop forever; three times the healthy duration is long enough to call it hung
  const limitMs = Math.max(60_000, 3 * (Date.now() - started))
  const coverage = Object.fromEntries(
    fs.readdirSync(covDir).map((f) => JSON.parse(fs.readFileSync(path.join(covDir, f), 'utf8')))
  )
  return { clean, limitMs, coverage }
}

/** Break a recorded commit by putting its source back to the parent version, keeping the new tests. */
function undo(dir, sha) {
  const changed = git(dir, 'diff', '--no-renames', '--name-only', `${sha}^`, sha).trim().split('\n')
  const touched = changed.filter(isSource)
  const parentFiles = new Set(git(dir, 'ls-tree', '-r', '--name-only', `${sha}^`, '--', srcDir).split('\n'))
  const existing = touched.filter((f) => parentFiles.has(f))
  if (existing.length) git(dir, 'checkout', '-q', `${sha}^`, '--', ...existing)
  for (const f of touched) if (!parentFiles.has(f)) fs.rmSync(path.join(dir, f), { force: true })
  return { touched, editedTests: changed.filter(isTest), subject: git(dir, 'log', '-1', '--format=%s', sha).trim() }
}

/** Break a recorded commit by planting one bug. No test is edited, so nothing hints at what to run. */
function plant(dir, sha, bug) {
  git(dir, 'reset', '-q', '--hard', sha)
  const target = path.join(dir, bug.file)
  const source = fs.readFileSync(target, 'utf8')
  fs.writeFileSync(target, source.slice(0, bug.start) + bug.text + source.slice(bug.end))
  return { touched: [bug.file], editedTests: [], subject: bug.id }
}

async function score(dir, sha, { clean, limitMs, coverage }, { touched, editedTests, subject }) {
  const tests = Object.keys(clean)
  const unrecorded = tests.filter((t) => !coverage[t])
  const diff = git(dir, 'diff', '-U0', '--no-renames', '--no-ext-diff', sha, '--', ...touched)

  // Selectors choose before seeing any result.
  const listed = await vitest(dir, ['list', '--filesOnly', '--json', '--changed', sha, testDir], hideOwnFiles, limitMs)
  let related = null
  try {
    related = JSON.parse(listed.stdout.slice(listed.stdout.indexOf('[')))
  } catch {} // vitest crashes when an edited file was deleted; the only safe answer is "run everything"
  const changed = changedLines(diff)
  const readSource = (f) => git(dir, 'show', `${sha}:${f}`)
  const readTest = (f) => fs.readFileSync(path.join(dir, f), 'utf8')
  const nearby = selectNearby(tests, touched)
  const selected = {
    nearby: [...nearby],
    'nearby + name search': [...new Set([...nearby, ...selectByName(tests, changed, readSource, readTest)])],
    vitest: related?.map((r) => `${r.projectName ?? ''}|${path.relative(dir, r.file)}`) ?? tests,
    // a test with no recording is always run
    coverage: [
      ...new Set([
        ...selectByCoverage(coverage, changed, readSource),
        ...unrecorded,
      ]),
    ],
  }

  // Truth: failures from the full suite that repeat on a second run and were not there before.
  const before = new Set(failures(clean))
  const first = failures(await runTests(dir, [testDir], limitMs)).filter((f) => !before.has(f))
  let truth = []
  if (first.length) {
    const again = await runTests(dir, [...new Set(first.map((f) => fileOf(f).split('|')[1]))], limitMs)
    const repeated = new Set(failures(again))
    truth = first.filter((f) => repeated.has(f))
  }
  return {
    subject,
    touched,
    editedTests,
    testMs: Object.fromEntries(tests.map((t) => [t, clean[t].ms])),
    cleanFailures: before.size,
    flaky: first.length - truth.length,
    unrecorded: unrecorded.length,
    vitestFellBack: related === null,
    truth,
    selected,
  }
}

/** Choose tests for every planted bug again, using a recording made `days` before the bug's commit. */
async function scoreOldRecording(dir, days) {
  const until = +git(repo, 'log', '-1', '--format=%ct', base) - days * 86400
  const sha = git(repo, 'rev-list', '-1', '--first-parent', `--before=${until}`, base).trim()
  if (!sha) throw new Error(`no commit is ${days} days older than ${base}`)
  const { coverage } = await record(dir, sha)
  const since = git(repo, 'diff', '--no-renames', '--name-only', sha, base).trim().split('\n')
  const edited = new Set(since)
  const readSource = (f) => git(repo, 'show', `${base}:${f}`)
  const selections = results.map((r) => {
    const tests = Object.keys(r.testMs)
    plant(dir, base, bugs[r.sha])
    const changed = changedLines(git(dir, 'diff', '-U0', '--no-ext-diff', base, '--', ...r.touched))
    const picked = selectByCoverage(coverage, changed, readSource)
    const asIs = tests.filter((t) => picked.has(t) || !coverage[t])
    // files re-recorded whenever they were edited make the choice a fresh recording would
    const mixed = tests.filter((t) => (edited.has(t.split('|')[1]) ? r.selected.coverage : asIs).includes(t))
    const withOutdated = (chosen, editedTests) => {
      const extra = selectOutdated(tests, coverage, r.touched, editedTests)
      return tests.filter((t) => extra.has(t) || chosen.includes(t))
    }
    return {
      [`coverage, ${days}d old`]: asIs,
      [`coverage, ${days}d old, edited tests always run`]: withOutdated(asIs, edited),
      [`coverage, ${days}d old, edited tests re-recorded`]: withOutdated(mixed, new Set()),
    }
  })
  const recording = {
    sha: sha.slice(0, 8),
    commits: +git(repo, 'rev-list', '--count', `${sha}..${base}`),
    sourceFiles: since.filter(isSource).length,
    recordedTests: Object.keys(coverage).length,
  }
  console.log(`scored a recording from ${days} days earlier`, recording)
  return { recording, selections }
}

/** Print how much longer the full suite takes when it is being recorded. */
async function timeRecording(dir, rounds) {
  const covDir = path.join(dir, '.replay-coverage')
  fs.mkdirSync(covDir)
  const run = async (env) => {
    const started = performance.now()
    const files = Object.values(await runTests(dir, [testDir], 15 * 60_000, env))
    return { clock: performance.now() - started, tests: files.reduce((sum, f) => sum + f.ms, 0) }
  }
  await run({}) // fills the transform cache, so no timed run pays for it
  const plain = []
  const recorded = []
  for (let i = 0; i < rounds; i++) {
    // swap the order each round, so a busy spell on the machine doesn't always hit the same side
    const sides = [() => run({}).then((t) => plain.push(t)), () => run({ REPLAY_COVERAGE: covDir }).then((t) => recorded.push(t))]
    for (const side of i % 2 ? sides.reverse() : sides) await side()
  }
  const median = (xs) => xs.sort((a, b) => a - b)[Math.floor(xs.length / 2)]
  for (const kind of ['clock', 'tests']) {
    const [a, b] = [plain, recorded].map((side) => median(side.map((t) => t[kind])) / 1000)
    const each = plain.map((t, i) => (100 * (recorded[i][kind] / t[kind] - 1)).toFixed(0) + '%')
    console.log(`${kind}: ${a.toFixed(1)}s plain, ${b.toFixed(1)}s recorded, ${(100 * (b / a - 1)).toFixed(0)}% more (rounds: ${each.join(', ')})`)
  }
  const bytes = fs.readdirSync(covDir).reduce((sum, f) => sum + fs.statSync(path.join(covDir, f)).size, 0)
  console.log(`recording size: ${(bytes / 1e6).toFixed(1)} MB`)
}

const bugs = opt.plant ? Object.fromEntries(plantBugs().map((b) => [b.id, b])) : null
const base = git(repo, 'rev-parse', '--short', opt.until).trim()
// each entry is a commit to undo or, with --plant, a bug to add to one commit
const commits = opt.time ? [] : bugs ? Object.keys(bugs) : pickCommits()
const previous = !opt.time && fs.existsSync(opt.out) ? JSON.parse(fs.readFileSync(opt.out, 'utf8')) : null
if (previous && String(previous.commits) !== String(commits)) {
  throw new Error(`${opt.out} holds a different set of ${bugs ? 'bugs' : 'commits'}; pass another --out`)
}
const results = previous?.results ?? []
const errors = []
const recordings = previous?.recordings ?? {}
const save = () =>
  fs.writeFileSync(
    opt.out,
    JSON.stringify({ repo: path.basename(repo), planted: opt.plant, commits, recordings, results, errors })
  )
const finished = new Set(results.map((r) => r.sha))
const queue = commits.filter((c) => !finished.has(c))
const ages = opt.ages?.split(',').map(Number) ?? []
const ageQueue = [...ages]
const aged = {}
if (!opt.time) console.log(`replaying ${queue.length} of ${commits.length} ${bugs ? 'planted bugs' : 'commits'}`)

const dirs = []
const cleanUp = () => {
  for (const child of running) killGroup(child)
  for (const dir of dirs.splice(0)) git(repo, 'worktree', 'remove', '--force', dir)
  fs.rmSync(tmp, { recursive: true, force: true })
}
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    cleanUp()
    process.exit(1)
  })
}
try {
  if (opt.time) {
    dirs.push(makeWorktree(0))
    await timeRecording(dirs[0], +opt.time)
  }
  for (let i = 0; i < Math.min(+opt.jobs, Math.max(queue.length, ages.length)); i++) dirs.push(makeWorktree(i))
  await Promise.all(
    [...dirs].map(async (dir) => {
      const healthy = bugs && queue.length && (await record(dir, base))
      for (let sha; (sha = queue.shift()); ) {
        try {
          const r = bugs
            ? { sha, ...(await score(dir, base, healthy, plant(dir, base, bugs[sha]))) }
            : { sha, ...(await score(dir, sha, await record(dir, sha), undo(dir, sha))) }
          results.push(r)
          const missed = Object.entries(r.selected).map(
            ([k, s]) => `${k} ${r.truth.filter((f) => !s.includes(fileOf(f))).length}`
          )
          console.log(`${results.length}/${commits.length} ${sha} failures ${r.truth.length} | missed: ${missed.join(', ')}`)
        } catch (e) {
          errors.push({ sha, error: String(e.message).slice(0, 2000) })
          console.error(`${sha} ERROR ${String(e.message).slice(0, 500)}`)
        }
        save()
      }
    })
  )
  await Promise.all(
    [...dirs].map(async (dir) => {
      for (let days; (days = ageQueue.shift()); ) aged[days] = await scoreOldRecording(dir, days)
    })
  )
  for (const days of ages) {
    recordings[days] = aged[days].recording
    results.forEach((r, i) => Object.assign(r.selected, aged[days].selections[i]))
  }
  if (ages.length) save()
} finally {
  cleanUp()
}
