import { posix, win32 } from 'node:path'
import type { Manifest } from './manifest'

export type PluginsRootResult = { ok: true; root: string } | { ok: false; error: string }

const NO_ROOT = 'Cannot determine the plugins folder: set "root" in plugins.yaml'

/** Windows-style when the path has a drive letter or a backslash; everything else is posix. */
const isWin32Style = (p: string): boolean => /^[A-Za-z]:|\\/.test(p)

/** Longest shared leading run of segments (case-insensitive on win32). */
function commonSegments(lists: string[][], fold: (s: string) => string): string[] {
  const first = lists[0] ?? []
  let n = 0
  while (n < first.length && lists.every((l) => l[n] !== undefined && fold(l[n]!) === fold(first[n]!))) n++
  return first.slice(0, n)
}

function commonParentWin32(paths: string[]): string | null {
  const lists = paths.map((p) => win32.normalize(p).replace(/[\\/]+$/, '').split(/[\\/]+/))
  const shared = commonSegments(lists, (s) => s.toLowerCase())
  // Never the project itself, and never a bare drive: keep at least one folder below it.
  const parent = shared.slice(0, Math.min(shared.length, Math.min(...lists.map((l) => l.length)) - 1))
  return parent.length >= 2 ? parent.join('\\') : null
}

function commonParentPosix(paths: string[]): string | null {
  const lists = paths.map((p) => posix.normalize(p).replace(/\/+$/, '').split('/'))
  const shared = commonSegments(lists, (s) => s)
  const parent = shared.slice(0, Math.min(shared.length, Math.min(...lists.map((l) => l.length)) - 1))
  return parent.length >= 2 ? parent.join('/') : null
}

/**
 * The folder that contains the managed plugin projects: the manifest's optional `root`, else the
 * deepest folder shared by every project path. Pure; the caller checks that it exists on disk.
 */
export function resolvePluginsRoot(manifest: Pick<Manifest, 'root' | 'projects'>): PluginsRootResult {
  if (manifest.root) return { ok: true, root: manifest.root }
  const paths = manifest.projects.map((p) => p.path)
  if (paths.length === 0) return { ok: false, error: NO_ROOT }
  const root = paths.every(isWin32Style) ? commonParentWin32(paths) : commonParentPosix(paths)
  return root ? { ok: true, root } : { ok: false, error: `${NO_ROOT} (the projects share no common parent folder)` }
}
