#!/usr/bin/env node
import fs from 'node:fs'

const { repo, commits, results, errors } = JSON.parse(fs.readFileSync(process.argv[2] ?? 'results.json', 'utf8'))
const fileOf = (failure) => failure.split('|').slice(0, 2).join('|')
const sum = (xs) => xs.reduce((a, b) => a + b, 0)
const count = (test) => results.filter(test).length
const pct = (a, b) => (b ? ((100 * a) / b).toFixed(1) + '%' : 'n/a')

// anyone who just edited a test would run it, so score that habit too
for (const r of results) {
  const edited = Object.keys(r.testMs).filter((t) => r.editedTests.includes(t.split('|')[1]))
  const { nearby, ...rest } = r.selected
  r.selected = { nearby, 'nearby + edited tests': [...new Set([...nearby, ...edited])], ...rest }
}

const broken = results.filter((r) => r.truth.length)
const total = sum(broken.map((r) => r.truth.length))
// failures in test files the commit itself did not edit: nothing hints that these need running
const distant = (r) => r.truth.filter((f) => !r.editedTests.includes(fileOf(f).split('|')[1]))
const totalDistant = sum(broken.map((r) => distant(r).length))

console.log(`# Replay of ${commits.length} commits from ${repo}\n`)
console.log(`- replayed without error: ${results.length}`)
console.log(`- undoing the change broke at least one test: ${broken.length} commits, ${total} failing tests`)
console.log(`- of those failures, in test files the commit did not edit: ${totalDistant}`)
console.log(`- commits where a test hung: ${count((r) => r.truth.some((f) => f.endsWith('|<hung>')))}`)
console.log(`- flaky failures discarded: ${sum(results.map((r) => r.flaky))}`)
console.log(`- commits with failures before the change was undone (ignored): ${count((r) => r.cleanFailures)}`)
console.log(`- commits where vitest's own selection crashed, so it ran everything: ${count((r) => r.vitestFellBack)}\n`)
console.log('| Selector | Failing tests missed | Missed in unedited test files | Commits with a miss | Broken commits it called safe | Share of test time |')
console.log('|---|---|---|---|---|---|')
for (const name of Object.keys(results[0]?.selected ?? {})) {
  const misses = (r, failures) => failures.filter((f) => !r.selected[name].includes(fileOf(f))).length
  const missed = sum(broken.map((r) => misses(r, r.truth)))
  const missedDistant = sum(broken.map((r) => misses(r, distant(r))))
  const time = sum(results.map((r) => sum(r.selected[name].map((t) => r.testMs[t] ?? 0))))
  const all = sum(results.map((r) => sum(Object.values(r.testMs))))
  console.log(
    `| ${name} | ${missed} of ${total} (${pct(missed, total)}) | ${missedDistant} of ${totalDistant} ` +
      `| ${broken.filter((r) => misses(r, r.truth)).length} of ${broken.length} ` +
      `| ${broken.filter((r) => misses(r, r.truth) === r.truth.length).length} of ${broken.length} | ${pct(time, all)} |`
  )
}
console.log('\n## Misses\n')
for (const r of broken)
  for (const [name, picked] of Object.entries(r.selected)) {
    const files = [...new Set(r.truth.map(fileOf).filter((f) => !picked.includes(f)))]
    if (files.length) console.log(`- ${r.sha} ${name}: ${files.map((f) => f.split('|')[1]).join(', ')} (changed ${r.touched.join(', ')})`)
  }
if (errors.length) console.log('\n## Errors\n\n' + errors.map((e) => `- ${e.sha}: ${e.error.split('\n')[0]}`).join('\n'))
