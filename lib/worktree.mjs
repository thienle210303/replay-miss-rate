import fs from 'node:fs'
import path from 'node:path'

const inside = (dir, p) => !path.relative(dir, p).startsWith('..')

/**
 * Give a worktree the repo's installed dependencies without copying them.
 * Links to workspace packages are redirected to the worktree, so tests never
 * load source from the original checkout.
 */
export function linkDependencies(repo, dir, packageDirs) {
  const linkInto = (from, to) => {
    fs.mkdirSync(to, { recursive: true })
    for (const name of fs.readdirSync(from)) {
      const source = path.join(from, name)
      if (name.startsWith('@')) {
        linkInto(source, path.join(to, name))
        continue
      }
      const real = fs.realpathSync(source)
      const rel = path.relative(repo, real)
      const isWorkspace = inside(repo, real) && !rel.split(path.sep).includes('node_modules')
      fs.symlinkSync(isWorkspace ? path.join(dir, rel) : source, path.join(to, name))
    }
  }
  for (const pkg of packageDirs) {
    const from = path.join(repo, pkg, 'node_modules')
    if (fs.existsSync(from) && fs.existsSync(path.join(dir, pkg))) linkInto(from, path.join(dir, pkg, 'node_modules'))
  }
}
