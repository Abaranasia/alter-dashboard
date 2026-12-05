/** Runs `git -C <cwd> <args>` and resolves with stdout. Rejects on non-zero exit. */
export type GitRunner = (cwd: string, args: string[]) => Promise<string>

export interface GitDeps {
  git: GitRunner
  pathExists: (path: string) => boolean
}

export interface CommitInfo {
  hash: string
  date: string
  subject: string
}

export interface GitStatus {
  branch: string
  detached: boolean
  lastCommit: CommitInfo | null
  dirty: boolean
  changedFiles: number
  tag: string | null
  latestFeatures: string[]
}

export type GitErrorCode = 'path-missing' | 'not-a-repo' | 'git-failed'
export type GitStatusResult =
  | ({ ok: true } & GitStatus)
  | { ok: false; code: GitErrorCode; error: string }

const FEAT_RE = /^feat(\([^)]*\))?!?:\s/
const FEATURE_LIMIT = 5
const LOG_SCAN_LIMIT = 200

export function extractFeatureSubjects(subjects: string[], limit = FEATURE_LIMIT): string[] {
  return subjects.filter((s) => FEAT_RE.test(s)).slice(0, limit)
}

const lines = (out: string): string[] => out.split(/\r?\n/).filter((l) => l.trim() !== '')

async function attempt<T>(fn: () => Promise<T>): Promise<T | null> {
  try {
    return await fn()
  } catch {
    return null
  }
}

export async function readGitStatus(path: string, deps: GitDeps): Promise<GitStatusResult> {
  const { git } = deps
  try {
    if (!deps.pathExists(path)) {
      return { ok: false, code: 'path-missing', error: `Path does not exist: ${path}` }
    }
    const inside = await attempt(() => git(path, ['rev-parse', '--is-inside-work-tree']))
    if (inside === null || inside.trim() !== 'true') {
      return { ok: false, code: 'not-a-repo', error: `Not a git repository: ${path}` }
    }

    const symbolic = await attempt(() => git(path, ['symbolic-ref', '--short', '-q', 'HEAD']))
    const head = await attempt(() => git(path, ['rev-parse', '--verify', '--short', 'HEAD']))
    const hasCommits = head !== null
    const detached = symbolic === null
    const branch = symbolic !== null ? symbolic.trim() : (head?.trim() ?? 'HEAD')

    const status = lines(await git(path, ['status', '--porcelain']))

    let lastCommit: CommitInfo | null = null
    let tag: string | null = null
    let latestFeatures: string[] = []
    if (hasCommits) {
      const raw = await attempt(() => git(path, ['log', '-1', '--format=%h%x1f%aI%x1f%s']))
      const [hash, date, ...rest] = (raw ?? '').trim().split('\x1f')
      if (hash && date) lastCommit = { hash, date, subject: rest.join('\x1f') }
      const t = await attempt(() => git(path, ['describe', '--tags', '--abbrev=0']))
      tag = t && t.trim() !== '' ? t.trim() : null
      const subjects = await attempt(() => git(path, ['log', '-n', String(LOG_SCAN_LIMIT), '--format=%s']))
      latestFeatures = extractFeatureSubjects(lines(subjects ?? ''))
    }

    return {
      ok: true,
      branch,
      detached,
      lastCommit,
      dirty: status.length > 0,
      changedFiles: status.length,
      tag,
      latestFeatures
    }
  } catch (e) {
    return { ok: false, code: 'git-failed', error: `git failed: ${(e as Error).message}` }
  }
}
