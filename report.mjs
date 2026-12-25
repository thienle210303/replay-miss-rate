#!/usr/bin/env node
import fs from 'node:fs'
import { isTest } from './lib/select.mjs'

const { repo, commits, results, errors } = JSON.parse(fs.readFileSync(process.argv[2] ?? 'results.json', 'utf8'))
const fileOf = (failure) => failure.split('|').slice(0, 2).join('|')
const sum = (xs) => xs.reduce((a, b) => a + b, 0)
const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b)
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2
}
const pct = (a, b) => (b ? ((100 * a) / b).toFixed(1) + '%' : 'n/a')

const broken = results.filter((r) => r.truth.length)
const total = sum(broken.map((r) => r.truth.length))
console.log(`# Replay of ${commits.length} commits from ${repo}\n`)
console.log(`- replayed without error: ${results.length}`)
console.log(`- undoing the change broke at least one test: ${broken.length} commits, ${total} failing tests`)
console.log(`- flaky failures discarded: ${sum(results.map((r) => r.flaky))}`)
console.log(`- commits whose healthy version already had failures: ${results.filter((r) => r.cleanFailures).length}\n`)
console.log('| Selector | Failing tests missed | Commits with a miss | Median share of test files run | Median share of test time | Total share of test time |')
console.log('|---|---|---|---|---|---|')
for (const name of Object.keys(results[0]?.selected ?? {})) {
  const missed = broken.map((r) => r.truth.filter((f) => !r.selected[name].includes(fileOf(f))))
  const time = (r) => sum(r.selected[name].map((t) => r.testMs[t] ?? 0))
  const all = (r) => sum(Object.values(r.testMs))
  console.log(
    `| ${name} | ${sum(missed.map((m) => m.length))} (${pct(sum(missed.map((m) => m.length)), total)}) ` +
      `| ${missed.filter((m) => m.length).length} of ${broken.length} ` +
      `| ${pct(median(results.map((r) => r.selected[name].length / Object.keys(r.testMs).length)), 1)} ` +
      `| ${pct(median(results.map((r) => time(r) / all(r))), 1)} ` +
      `| ${pct(sum(results.map(time)), sum(results.map(all)))} |`
  )
}
console.log('\n## Misses\n')
for (const r of broken)
  for (const [name, picked] of Object.entries(r.selected)) {
    const files = [...new Set(r.truth.map(fileOf).filter((f) => !picked.includes(f)))]
    if (files.length) console.log(`- ${r.sha} ${name}: ${files.join(', ')} (changed ${r.touched.filter((f) => !isTest(f)).join(', ')})`)
  }
if (errors.length) console.log('\n## Errors\n\n' + errors.map((e) => `- ${e.sha}: ${e.error.split('\n')[0]}`).join('\n'))
