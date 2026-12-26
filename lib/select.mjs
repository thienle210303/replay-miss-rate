import path from 'node:path'
import ts from 'typescript'

export const isTest = (f) => /\.(test|spec)\.[cm]?[jt]sx?$/.test(f)

/** Parse `git diff -U0` output into the old-side line ranges that changed in each file. */
export function changedLines(diff) {
  const files = {}
  let file
  for (const line of diff.split('\n')) {
    if (line.startsWith('--- ')) file = line === '--- /dev/null' ? null : line.slice(6)
    // a file that only exists on the new side has no recorded coverage to consult
    else if (line.startsWith('+++ ') && file === null) files[line.slice(6)] = null
    const hunk = /^@@ -(\d+)(?:,(\d+))? /.exec(line)
    if (hunk && file) {
      const start = +hunk[1]
      const count = hunk[2] === undefined ? 1 : +hunk[2]
      // a pure insertion sits between `start` and `start + 1`
      ;(files[file] ??= []).push([start, count ? start + count - 1 : start + 1])
    }
  }
  return files
}

/** Name V8 would report for a function node, or undefined when it is anonymous. */
function v8Name(node) {
  if (!ts.isFunctionLike(node) || !node.body) return
  if (ts.isConstructorDeclaration(node)) return node.parent.name?.text
  const named = node.name ? node : node.parent
  const isValue = named === node || named.initializer === node
  if (!isValue || !named.name || !('text' in named.name)) return
  const prefix = ts.isGetAccessor(node) ? 'get ' : ts.isSetAccessor(node) ? 'set ' : ''
  return prefix + named.name.text
}

/** Innermost named function wholly containing each range; null means module level. */
export function enclosingFunctions(source, fileName, ranges) {
  const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true)
  const lineOf = (pos) => sf.getLineAndCharacterOfPosition(pos).line + 1
  return ranges.map(([from, to]) => {
    let found = null
    const visit = (node) => {
      // use the body, so an edit to a signature or default value counts as the outer scope
      if (node.body && lineOf(node.body.getStart()) <= from && lineOf(node.body.end) >= to) {
        found = v8Name(node) ?? found
      }
      if (lineOf(node.getStart()) <= to && lineOf(node.end) >= from) ts.forEachChild(node, visit)
    }
    visit(sf)
    return found
  })
}

/**
 * Tests whose recorded run executed a changed function.
 * coverage: { testKey: { sourceFile: { functionName: wasExecuted } } }
 * Anything uncertain widens to every test that loaded the file.
 */
export function selectByCoverage(coverage, changed, readSource) {
  const picked = new Set()
  for (const [file, ranges] of Object.entries(changed)) {
    const users = Object.entries(coverage).filter(([, files]) => files[file])
    const names = ranges ? enclosingFunctions(readSource(file), file, ranges) : [null]
    for (const name of names) {
      const known = name !== null && users.some(([, files]) => name in files[file])
      for (const [test, files] of users) if (!known || files[file][name]) picked.add(test)
    }
  }
  return picked
}

const stem = (f) => path.posix.basename(f).split('.')[0].toLowerCase()

/** What a developer or agent does by hand: run tests beside the edited file or named after it. */
export function selectNearby(tests, changedFiles) {
  const dirs = new Set(changedFiles.map((f) => path.posix.dirname(f)))
  const names = new Set(changedFiles.map(stem).filter((n) => n !== 'index'))
  return new Set(
    tests.filter((t) => {
      const file = t.split('|')[1]
      return dirs.has(path.posix.dirname(file)) || names.has(stem(file))
    })
  )
}

/** What a more careful agent does: also search the test files for the name of each edited function. */
export function selectByName(tests, changed, readSource, readTest) {
  const names = Object.entries(changed).flatMap(([file, ranges]) =>
    ranges ? enclosingFunctions(readSource(file), file, ranges).filter(Boolean) : []
  )
  const patterns = names.map((n) => new RegExp(`(?<![\\w$])${n.replace(/^[gs]et /, '').replaceAll('$', '\\$')}(?![\\w$])`))
  return new Set(tests.filter((t) => patterns.some((p) => p.test(readTest(t.split('|')[1])))))
}

/** Extra tests a careful tool adds when its recording is old: ones it can no longer vouch for. */
export function selectOutdated(tests, coverage, changedFiles, editedSince) {
  const recorded = (file) => Object.values(coverage).some((files) => files[file])
  if (!changedFiles.every(recorded)) return new Set(tests)
  return new Set(tests.filter((t) => editedSince.has(t.split('|')[1])))
}
