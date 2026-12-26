// Vitest reporter: one record per project and test file, saved as it goes so a hang still leaves a trace.
import fs from 'node:fs'

const keyOf = (m) => `${m.project.name}|${m.relativeModuleId}`

export default class {
  files = {}
  save(done) {
    fs.writeFileSync(process.env.REPLAY_REPORT, JSON.stringify({ files: this.files, done }))
  }
  onTestModuleQueued(m) {
    this.files[keyOf(m)] = { state: 'queued', failed: [], ms: 0 }
  }
  onTestModuleStart(m) {
    this.files[keyOf(m)] = { state: 'started', failed: [], ms: 0 }
    this.save(false)
  }
  onTestModuleEnd(m) {
    this.files[keyOf(m)] = this.result(m)
    this.save(false)
  }
  onTestRunEnd(modules) {
    for (const m of modules) this.files[keyOf(m)] = this.result(m)
    this.save(true)
  }
  result(m) {
    const failed = []
    for (const t of m.children.allTests()) if (t.result().state === 'failed') failed.push(t.fullName)
    // the file could not even load, e.g. its import no longer exists
    if (!failed.length && m.state() === 'failed') failed.push('<file failed>')
    const d = m.diagnostic()
    const ms = Math.round(d.duration + d.collectDuration + d.setupDuration + d.environmentSetupDuration)
    return { state: 'ended', failed, ms }
  }
}
