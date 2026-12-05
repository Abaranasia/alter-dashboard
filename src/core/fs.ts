export interface DirEntry {
  name: string
  isDirectory: boolean
}

/** Read-only filesystem port injected into core readers. Adapters may reject; readers never throw. */
export interface FsPort {
  readFile: (path: string) => Promise<string>
  listDir: (path: string) => Promise<DirEntry[]>
  pathExists: (path: string) => Promise<boolean>
  /** null when the path does not exist or cannot be inspected. */
  stat: (path: string) => Promise<{ mtimeMs: number; isDirectory: boolean } | null>
}

/** Joins path segments using the separator style of `base` (backslash for Windows paths). */
export function joinPath(base: string, ...parts: string[]): string {
  const sep = base.includes('\\') && !base.includes('/') ? '\\' : '/'
  const trimmed = base.replace(/[\\/]+$/, '')
  return [trimmed, ...parts].join(sep)
}
