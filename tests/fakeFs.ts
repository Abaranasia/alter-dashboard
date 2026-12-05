import type { FsPort } from '../src/core/fs'

/** In-memory FsPort. Keys are file paths using '/'; directories are derived from them. */
export function fakeFs(files: Record<string, string>, opts: { failRead?: string[] } = {}): FsPort {
  const keys = Object.keys(files)
  const isDir = (p: string) => keys.some((k) => k.startsWith(p + '/'))
  return {
    async readFile(p) {
      if (opts.failRead?.includes(p)) throw new Error(`EACCES: ${p}`)
      const v = files[p]
      if (v === undefined) throw new Error(`ENOENT: ${p}`)
      return v
    },
    async listDir(p) {
      if (!isDir(p)) throw new Error(`ENOENT: ${p}`)
      const seen = new Map<string, boolean>()
      for (const k of keys) {
        if (!k.startsWith(p + '/')) continue
        const rest = k.slice(p.length + 1)
        const [name, ...more] = rest.split('/')
        seen.set(name!, seen.get(name!) === true || more.length > 0)
      }
      return [...seen].map(([name, isDirectory]) => ({ name, isDirectory }))
    },
    async pathExists(p) {
      return p in files || isDir(p)
    }
  }
}
