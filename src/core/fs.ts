export interface DirEntry {
  name: string
  /** True only for real directories; a symlink/junction to a directory is never reported as one. */
  isDirectory: boolean
  /** True for symlinks and Windows junctions (the entry itself, not its target). */
  isSymbolicLink?: boolean
}

export interface LinkStat {
  mtimeMs: number
  isDirectory: boolean
  isFile: boolean
  isSymbolicLink: boolean
}

/** Read-only filesystem port injected into core readers. Adapters may reject; readers never throw. */
export interface FsPort {
  readFile: (path: string) => Promise<string>
  listDir: (path: string) => Promise<DirEntry[]>
  pathExists: (path: string) => Promise<boolean>
  /** null when the path does not exist or cannot be inspected. */
  stat: (path: string) => Promise<{ mtimeMs: number; isDirectory: boolean } | null>
  /** Like stat but never follows a final symlink/junction; describes the link itself. null when missing. */
  lstat: (path: string) => Promise<LinkStat | null>
  /** Canonical path with every symlink/junction resolved. Rejects when the path cannot be resolved. */
  realpath: (path: string) => Promise<string>
}

/** Joins path segments using the separator style of `base` (backslash for Windows paths). */
export function joinPath(base: string, ...parts: string[]): string {
  const sep = base.includes('\\') && !base.includes('/') ? '\\' : '/'
  const trimmed = base.replace(/[\\/]+$/, '')
  return [trimmed, ...parts].join(sep)
}
