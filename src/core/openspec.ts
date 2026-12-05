import { joinPath, type DirEntry, type FsPort } from './fs'
import { parseChecklist } from './markdown'

export interface OpenspecDeps {
  fs: FsPort
}

export interface TaskProgress {
  done: number
  total: number
}

export interface ActiveChange {
  name: string
  /** Present artifacts in canonical order: proposal, design, tasks, explore, specs, verify-report. */
  artifacts: string[]
  /** null when tasks.md is missing, unreadable or contains no checkboxes. */
  progress: TaskProgress | null
}

export interface OpenspecSummary {
  hasConfig: boolean
  activeChanges: ActiveChange[]
  archived: { count: number; latest: string | null }
  specs: string[]
}

export type OpenspecResult =
  | { ok: true; present: false }
  | ({ ok: true; present: true } & OpenspecSummary)
  | { ok: false; error: string }

const ARCHIVE_DIR = 'archive'
const DATED_RE = /^\d{4}-\d{2}-\d{2}-/

async function listOrEmpty(fs: FsPort, path: string): Promise<DirEntry[]> {
  try {
    return await fs.listDir(path)
  } catch {
    return []
  }
}

const dirNames = (entries: DirEntry[]): string[] =>
  entries
    .filter((e) => e.isDirectory)
    .map((e) => e.name)
    .sort()

function artifactsOf(entries: DirEntry[]): string[] {
  const has = (name: string) => entries.some((e) => !e.isDirectory && e.name === `${name}.md`)
  const out = ['proposal', 'design', 'tasks', 'explore'].filter(has)
  if (entries.some((e) => e.isDirectory && e.name === 'specs')) out.push('specs')
  if (entries.some((e) => !e.isDirectory && /^verify-report.*\.md$/.test(e.name))) out.push('verify-report')
  return out
}

async function readProgress(fs: FsPort, path: string): Promise<TaskProgress | null> {
  try {
    const { done, total } = parseChecklist(await fs.readFile(path))
    return total > 0 ? { done, total } : null
  } catch {
    return null
  }
}

function latestArchived(names: string[]): string | null {
  if (names.length === 0) return null
  const dated = names.filter((n) => DATED_RE.test(n)).sort()
  return dated.length > 0 ? dated[dated.length - 1]! : [...names].sort().pop()!
}

export async function readOpenspec(projectPath: string, deps: OpenspecDeps): Promise<OpenspecResult> {
  const { fs } = deps
  const root = joinPath(projectPath, 'openspec')
  try {
    if (!(await fs.pathExists(root))) return { ok: true, present: false }

    const rootEntries = await fs.listDir(root)
    const hasConfig = rootEntries.some((e) => !e.isDirectory && e.name === 'config.yaml')

    const changesDir = joinPath(root, 'changes')
    const changeEntries = await listOrEmpty(fs, changesDir)
    const activeNames = dirNames(changeEntries).filter((n) => n !== ARCHIVE_DIR)
    const activeChanges: ActiveChange[] = []
    for (const name of activeNames) {
      const dir = joinPath(changesDir, name)
      const entries = await listOrEmpty(fs, dir)
      const artifacts = artifactsOf(entries)
      const progress = artifacts.includes('tasks') ? await readProgress(fs, joinPath(dir, 'tasks.md')) : null
      activeChanges.push({ name, artifacts, progress })
    }

    const archivedNames = dirNames(await listOrEmpty(fs, joinPath(changesDir, ARCHIVE_DIR)))
    const specs = dirNames(await listOrEmpty(fs, joinPath(root, 'specs')))

    return {
      ok: true,
      present: true,
      hasConfig,
      activeChanges,
      archived: { count: archivedNames.length, latest: latestArchived(archivedNames) },
      specs
    }
  } catch (e) {
    return { ok: false, error: `Cannot read ${root}: ${(e as Error).message}` }
  }
}
