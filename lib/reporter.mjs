// Vitest reporter: one record per project and test file.
import fs from 'node:fs'

export default class {
  onTestRunEnd(modules, errors) {
    const files = {}
    for (const m of modules) {
      const failed = []
      for (const t of m.children.allTests()) if (t.result().state === 'failed') failed.push(t.fullName)
      // the file could not even load, e.g. its import no longer exists
      if (!failed.length && m.state() === 'failed') failed.push('<file failed>')
      const d = m.diagnostic()
      files[`${m.project.name}|${m.relativeModuleId}`] = {
        failed,
        ms: Math.round(d.duration + d.collectDuration + d.setupDuration + d.environmentSetupDuration),
      }
    }
    fs.writeFileSync(process.env.REPLAY_REPORT, JSON.stringify({ files, errors: errors.length }))
  }
}
