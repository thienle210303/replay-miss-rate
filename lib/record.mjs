// Vitest setup file: records which source functions each test file executed.
import fs from 'node:fs'
import inspector from 'node:inspector'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, expect } from 'vitest'

const session = new inspector.Session()
session.connect()
session.post('Profiler.enable')
session.post('Profiler.startPreciseCoverage', { callCount: true, detailed: false })

afterAll(() => {
  const root = process.env.REPLAY_ROOT
  session.post('Profiler.takePreciseCoverage', (err, res) => {
    if (err) throw err
    const files = {}
    for (const { url, functions } of res.result) {
      const abs = url.startsWith('file:') ? fileURLToPath(url) : url
      const rel = path.relative(root, abs.split('?')[0])
      if (rel.startsWith('..') || path.isAbsolute(rel) || rel.includes('node_modules')) continue
      const seen = (files[rel] ??= {})
      for (const f of functions) {
        if (f.functionName) seen[f.functionName] ||= f.ranges[0].count > 0
      }
    }
    const project = globalThis.__vitest_worker__?.ctx?.projectName ?? ''
    const key = `${project}|${path.relative(root, expect.getState().testPath)}`
    fs.writeFileSync(
      path.join(process.env.REPLAY_COVERAGE, encodeURIComponent(key) + '.json'),
      JSON.stringify([key, files])
    )
  })
  session.disconnect()
})
