import { posix, win32 } from 'node:path'
import { pathKey } from './discoverProjects'
import { joinPath, type FsPort } from './fs'

/**
 * Hands the conversation of a root ('+') session over to the project it scaffolded, by copying its
 * Claude Code transcript into that project's history folder so "Work with agent" resumes it.
 * Everything here is best effort: nothing rejects, and the original transcript is never moved.
 */
export interface RootHandoverDeps {
  /** Claude Code's history folder: <config>/projects. */
  projectsDir: string
  fs: Pick<FsPort, 'listDir' | 'lstat'>
  /** Creates the destination folder if needed; only ever extends an existing transcript, never diverges it. */
  copy: (source: string, destination: string) => Promise<void>
  discover: () => Promise<{ ok: true } | { ok: false; error: string }>
  loadProjects: () => Promise<readonly { id: string; path: string }[]>
  /** Receives every handover failure; nothing is rethrown. */
  onError: (error: unknown) => void
}

export interface RootSession {
  claudeId: string
  /** Plugins folder the session runs in. */
  root: string
  /** Manifest project ids when the session started; anything else is a candidate. */
  knownIds: ReadonlySet<string>
  /**
   * Untracked folders that were already buildable when the session started, so it did not create them.
   * null when they could not be listed: nothing is handed over then.
   */
  existingPaths: readonly string[] | null
}

interface LiveSession extends RootSession {
  /** Overlapped with another live root session, so a new project cannot be attributed to either. */
  ambiguous: boolean
}

/** Claude Code truncates and hashes longer folder names, which we do not reproduce. */
const MAX_DIR_NAME = 200

export function encodeProjectDir(path: string): string {
  return path.replace(/[^A-Za-z0-9]/g, '-')
}

const pathsFor = (p: string): typeof posix => (/^[A-Za-z]:|\\/.test(p) ? win32 : posix)

function isStrictlyInside(root: string, target: string): boolean {
  const path = pathsFor(root)
  const rel = path.relative(path.resolve(root), path.resolve(target))
  return rel !== '' && !/^\.\.([\\/]|$)/.test(rel) && !path.isAbsolute(rel)
}

export class RootHandover {
  private readonly live = new Map<string, LiveSession>()
  private readonly pending = new Set<Promise<void>>()

  constructor(private readonly deps: RootHandoverDeps) {}

  /** True while there is a session to hand over or a handover still running. */
  get busy(): boolean {
    return this.live.size > 0 || this.pending.size > 0
  }

  start(ptyId: string, session: RootSession): void {
    const ambiguous = this.live.size > 0
    if (ambiguous) for (const other of this.live.values()) other.ambiguous = true
    this.live.set(ptyId, { ...session, ambiguous })
  }

  /** The pty was killed or exited. Unknown and already ended ids are ignored. */
  end(ptyId: string): Promise<void> {
    const session = this.live.get(ptyId)
    if (!session) return Promise.resolve()
    this.live.delete(ptyId)
    return this.track(this.handOver(session))
  }

  async endAll(): Promise<void> {
    for (const ptyId of [...this.live.keys()]) void this.end(ptyId)
    await this.settle()
  }

  /** A root pty outlives its claude process, so hand over before the project's own agent starts. */
  async beforeProjectStart(projectId: string): Promise<void> {
    for (const session of this.live.values()) {
      if (!session.ambiguous && !session.knownIds.has(projectId)) void this.track(this.handOver(session, projectId))
    }
    await this.settle()
  }

  private async settle(): Promise<void> {
    await Promise.all(this.pending)
  }

  private track(work: Promise<void>): Promise<void> {
    const safe: Promise<void> = work
      .catch((error: unknown) => {
        this.deps.onError(error)
      })
      .catch(() => undefined)
      .finally(() => {
        this.pending.delete(safe)
      })
    this.pending.add(safe)
    return safe
  }

  private async handOver(session: LiveSession, onlyProjectId?: string): Promise<void> {
    if (session.ambiguous || !session.existingPaths) return
    const existing = new Set(session.existingPaths.map(pathKey))
    // Called before the first await so a renderer refresh right behind a kill shares this run.
    const discovered = await this.deps.discover()
    if (!discovered.ok) throw new Error(discovered.error)
    const candidates = (await this.deps.loadProjects()).filter(
      (p) => !session.knownIds.has(p.id) && !existing.has(pathKey(p.path)) && isStrictlyInside(session.root, p.path)
    )
    const [project] = candidates
    if (!project || candidates.length !== 1) return
    if (onlyProjectId !== undefined && project.id !== onlyProjectId) return
    const dirName = encodeProjectDir(pathsFor(project.path).resolve(project.path))
    if (dirName.length > MAX_DIR_NAME) return
    const file = `${session.claudeId}.jsonl`
    const source = await this.findTranscript(file)
    // Checked again: another root session may have started while we were waiting.
    if (source === null || session.ambiguous) return
    await this.deps.copy(source, joinPath(this.deps.projectsDir, dirName, file))
  }

  /** Searched by file name so the root folder never has to be re-encoded; newest wins if copied before. */
  private async findTranscript(file: string): Promise<string | null> {
    let best: { path: string; mtimeMs: number } | null = null
    for (const dir of await this.deps.fs.listDir(this.deps.projectsDir)) {
      if (!dir.isDirectory) continue
      const path = joinPath(this.deps.projectsDir, dir.name, file)
      const stat = await this.deps.fs.lstat(path)
      if (stat?.isFile && !stat.isSymbolicLink && (!best || stat.mtimeMs > best.mtimeMs)) {
        best = { path, mtimeMs: stat.mtimeMs }
      }
    }
    return best?.path ?? null
  }
}
