import path from 'node:path'
import ts from 'typescript'

const K = ts.SyntaxKind
const swaps = {
  [K.EqualsEqualsEqualsToken]: '!==',
  [K.ExclamationEqualsEqualsToken]: '===',
  [K.EqualsEqualsToken]: '!=',
  [K.ExclamationEqualsToken]: '==',
  [K.LessThanToken]: '<=',
  [K.LessThanEqualsToken]: '<',
  [K.GreaterThanToken]: '>=',
  [K.GreaterThanEqualsToken]: '>',
  [K.AmpersandAmpersandToken]: '||',
  [K.BarBarToken]: '&&',
  [K.PlusToken]: '-',
  [K.MinusToken]: '+',
}

const parse = (file, source) => ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true)

/** Every small bug that can be planted in a file: { id, file, start, end, text }. */
export function possibleBugs(file, source) {
  const sf = parse(file, source)
  const bugs = []
  const add = (node, text, label) => {
    const start = node.getStart()
    const { line, character } = sf.getLineAndCharacterOfPosition(start)
    bugs.push({ id: `${file}:${line + 1}:${character + 1} ${label}`, file, start, end: node.end, text })
  }
  const visit = (node) => {
    if (ts.isTypeNode(node) || ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) return
    if (ts.isBinaryExpression(node) && swaps[node.operatorToken.kind]) {
      const text = swaps[node.operatorToken.kind]
      add(node.operatorToken, text, `${node.operatorToken.getText()} to ${text}`)
    } else if (ts.isIfStatement(node)) add(node.expression, `!(${node.expression.getText()})`, 'negate if')
    else if (node.kind === K.TrueKeyword) add(node, 'false', 'true to false')
    else if (node.kind === K.FalseKeyword) add(node, 'true', 'false to true')
    else if (ts.isReturnStatement(node) && node.expression) add(node.expression, 'undefined', 'return undefined')
    else if (ts.isExpressionStatement(node) && ts.isCallExpression(node.expression)) {
      // `super()` can't be dropped without breaking every use of the class
      if (node.expression.expression.kind !== K.SuperKeyword) add(node, ';', 'drop call')
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return bugs
}

/** Files imported, for more than their types, by at least `min` other files. sources: { file: text } */
export function sharedFiles(sources, min) {
  const importers = {}
  for (const [file, source] of Object.entries(sources)) {
    const targets = new Set()
    for (const s of parse(file, source).statements) {
      const typeOnly = s.importClause?.isTypeOnly || s.isTypeOnly
      if (!(ts.isImportDeclaration(s) || ts.isExportDeclaration(s)) || typeOnly || !s.moduleSpecifier) continue
      if (!s.moduleSpecifier.text.startsWith('.')) continue
      const base = path.posix.join(path.posix.dirname(file), s.moduleSpecifier.text)
      const bare = base.replace(/\.jsx?$/, '')
      const options = [base, `${bare}.ts`, `${bare}.tsx`, `${bare}/index.ts`, `${bare}/index.tsx`]
      const target = options.find((f) => f in sources)
      if (target && target !== file) targets.add(target)
    }
    for (const t of targets) importers[t] = (importers[t] ?? 0) + 1
  }
  return Object.keys(importers).filter((f) => importers[f] >= min).sort()
}

/** Repeatable random choice that takes turns between files, so a long file can't dominate. */
export function pickBugs(sources, files, count, seed) {
  let state = seed
  const random = () => (state = (state * 48271) % 2147483647) / 2147483647
  const shuffle = (xs) => {
    for (let i = xs.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1))
      ;[xs[i], xs[j]] = [xs[j], xs[i]]
    }
    return xs
  }
  const piles = shuffle(files.map((f) => shuffle(possibleBugs(f, sources[f]))))
  const picked = []
  while (picked.length < count && piles.some((p) => p.length)) {
    for (const p of piles) if (p.length && picked.length < count) picked.push(p.pop())
  }
  return picked
}
