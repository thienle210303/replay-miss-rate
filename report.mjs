#!/usr/bin/env node
import fs from 'node:fs'

const { repo, planted, recordings = {}, commits, results, errors } = JSON.parse(fs.readFileSync(process.argv[2] ?? 'results.json', 'utf8'))
const fileOf = (failure) => failure.split('|').slice(0, 2).join('|')
const sum = (xs) => xs.reduce((a, b) => a + b, 0)
const count = (test) => results.filter(test).length
const pct = (a, b) => (b ? ((100 * a) / b).toFixed(1) + '%' : 'n/a')

// anyone who just edited a test would run it, so score that habit too (planted bugs come with no edited test)
for (const r of planted ? [] : results) {
  const edited = Object.keys(r.testMs).filter((t) => r.editedTests.includes(t.split('|')[1]))
  const { nearby, ...rest } = r.selected
  r.selected = { nearby, 'nearby + edited tests': [...new Set([...nearby, ...edited])], ...rest }
}

const broken = results.filter((r) => r.truth.length)
const total = sum(broken.map((r) => r.truth.length))
// failures in test files the commit itself did not edit: nothing hints that these need running
const distant = (r) => r.truth.filter((f) => !r.editedTests.includes(fileOf(f).split('|')[1]))
const totalDistant = sum(broken.map((r) => distant(r).length))

const unit = planted ? 'bugs' : 'commits'
console.log(`# ${planted ? `${commits.length} bugs planted in` : `Replay of ${commits.length} commits from`} ${repo}\n`)
console.log(`- replayed without error: ${results.length}`)
console.log(`- ${planted ? 'the bug' : 'undoing the change'} broke at least one test: ${broken.length} ${unit}, ${total} failing tests`)
if (!planted) console.log(`- of those failures, in test files the commit did not edit: ${totalDistant}`)
console.log(`- ${unit} where a test hung: ${count((r) => r.truth.some((f) => f.endsWith('|<hung>')))}`)
for (const [days, r] of Object.entries(recordings))
  console.log(`- recording ${days} days old: made at ${r.sha}, ${r.commits} commits and ${r.sourceFiles} changed source files earlier`)
console.log(`- flaky failures discarded: ${sum(results.map((r) => r.flaky))}`)
console.log(`- ${unit} with failures before the break (ignored): ${count((r) => r.cleanFailures)}`)
console.log(`- ${unit} where vitest's own selection crashed, so it ran everything: ${count((r) => r.vitestFellBack)}\n`)
const column = (text) => (planted ? '' : ` ${text} |`)
console.log(
  `| Selector | Failing tests missed |${column('Missed in unedited test files')} ${planted ? 'Bugs' : 'Commits'} with a miss ` +
    `| Broken ${unit} it called safe | Share of test time |`
)
console.log(`|---|---|${planted ? '' : '---|'}---|---|---|`)
for (const name of Object.keys(results[0]?.selected ?? {})) {
  const misses = (r, failures) => failures.filter((f) => !r.selected[name].includes(fileOf(f))).length
  const missed = sum(broken.map((r) => misses(r, r.truth)))
  const missedDistant = sum(broken.map((r) => misses(r, distant(r))))
  const time = sum(results.map((r) => sum(r.selected[name].map((t) => r.testMs[t] ?? 0))))
  const safe = broken.filter((r) => misses(r, r.truth) === r.truth.length)
  const none = safe.filter((r) => !r.selected[name].length).length
  const all = sum(results.map((r) => sum(Object.values(r.testMs))))
  console.log(
    `| ${name} | ${missed} of ${total} (${pct(missed, total)}) |${column(`${missedDistant} of ${totalDistant}`)}` +
      ` ${broken.filter((r) => misses(r, r.truth)).length} of ${broken.length} ` +
      `| ${safe.length} of ${broken.length}${none ? ` (${none} with no test picked)` : ''} | ${pct(time, all)} |`
  )
}
console.log('\n## Misses\n')
for (const r of broken)
  for (const [name, picked] of Object.entries(r.selected)) {
    const files = [...new Set(r.truth.map(fileOf).filter((f) => !picked.includes(f)))]
    if (files.length) console.log(`- ${r.sha} ${name}: ${files.map((f) => f.split('|')[1]).join(', ')} (changed ${r.touched.join(', ')})`)
  }
if (errors.length) console.log('\n## Errors\n\n' + errors.map((e) => `- ${e.sha}: ${e.error.split('\n')[0]}`).join('\n'))
