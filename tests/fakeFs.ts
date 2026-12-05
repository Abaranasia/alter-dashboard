import type { FsPort } from '../src/core/fs'

export interface FakeFsOptions {
  failRead?: string[]
  /** Paths whose listDir rejects (simulates EACCES). */
  failList?: string[]
  /** mtime (ms) per file path; files default to 0. */
  mtimes?: Record<string, number>
  /**
   * Symlinks/junctions: apparent path -> real target path. The link path itself is what the files
   * map is keyed by (the tree "as seen through the link"); lstat/listDir flag it as a link and
   * realpath resolves it to the target.
   */
  links?: Record<string, string>
}

/** In-memory FsPort. Keys are file paths using '/'; directories are derived from them. */
export function fakeFs(files: Record<string, string>, opts: FakeFsOptions = {}): FsPort {
  const keys = Object.keys(files)
  const isDir = (p: string) => keys.some((k) => k.startsWith(p + '/'))
  const isLink = (p: string) => opts.links !== undefined && p in opts.links
  const realOf = (p: string): string => {
    for (const [link, target] of Object.entries(opts.links ?? {})) {
      if (p === link) return target
      if (p.startsWith(link + '/')) return target + p.slice(link.length)
    }
    return p
  }
  return {
    async readFile(p) {
      if (opts.failRead?.includes(p)) throw new Error(`EACCES: ${p}`)
      const v = files[p]
      if (v === undefined) throw new Error(`ENOENT: ${p}`)
      return v
    },
    async listDir(p) {
      if (opts.failList?.includes(p)) throw new Error(`EACCES: ${p}`)
      if (!isDir(p)) throw new Error(`ENOENT: ${p}`)
      const seen = new Map<string, boolean>()
      for (const k of keys) {
        if (!k.startsWith(p + '/')) continue
        const rest = k.slice(p.length + 1)
        const [name, ...more] = rest.split('/')
        seen.set(name!, seen.get(name!) === true || more.length > 0)
      }
      return [...seen].map(([name, isDirectory]) => {
        const link = isLink(`${p}/${name}`)
        return link ? { name, isDirectory, isSymbolicLink: true } : { name, isDirectory }
      })
    },
    async pathExists(p) {
      return p in files || isDir(p)
    },
    async stat(p) {
      if (p in files) return { mtimeMs: opts.mtimes?.[p] ?? 0, isDirectory: false }
      if (isDir(p)) return { mtimeMs: 0, isDirectory: true }
      return null
    },
    async lstat(p) {
      const link = isLink(p)
      if (p in files) return { mtimeMs: opts.mtimes?.[p] ?? 0, isDirectory: false, isFile: !link, isSymbolicLink: link }
      if (isDir(p)) return { mtimeMs: 0, isDirectory: !link, isFile: false, isSymbolicLink: link }
      return null
    },
    async realpath(p) {
      if (!(p in files) && !isDir(p)) throw new Error(`ENOENT: ${p}`)
      return realOf(p)
    }
  }
}
