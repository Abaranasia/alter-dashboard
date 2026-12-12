import type { AlterApi } from '../../shared/ipc'

export interface Session {
  id: string
  /** Null for the root agent session, which belongs to the plugins folder rather than a project. */
  projectId: string | null
  title: string
  /** 'build' sessions run the manifest build and block further builds for the project; 'validate' runs pluginval on the built plugin; 'root' runs the agent in the plugins folder. */
  kind: 'agent' | 'build' | 'validate' | 'root'
  exited: boolean
  exitCode?: number
  /** Set when a build or validate terminal printed its final marker; the terminal itself stays open. */
  buildDone?: { ok: boolean }
  /** Set once the title was changed, by the user or automatically; protects it from further auto-renames. */
  renamed?: boolean
  /** Output received so far; replayed when the xterm view mounts. */
  chunks: string[]
}

/** Other root ('+') tabs that are still running and unnamed: any of them could have scaffolded a new project. */
export function countOtherLiveRootTabs(
  sessions: readonly Pick<Session, 'id' | 'kind' | 'exited' | 'renamed'>[],
  sessionId: string
): number {
  return sessions.filter((s) => s.id !== sessionId && s.kind === 'root' && !s.exited && !s.renamed).length
}

/**
 * Title for a root ('+') tab after discovery: the new project's name when exactly one project
 * was added, the tab was never renamed, and no other live root tab could have created it (discovery
 * cannot tell tabs apart, so with several candidates the tab keeps its title); null otherwise.
 */
export function pickRootTabTitle(
  session: Pick<Session, 'kind' | 'renamed'> | undefined,
  added: readonly { id: string; name: string }[],
  otherLiveRootTabs = 0
): string | null {
  if (!session || session.kind !== 'root' || session.renamed || otherLiveRootTabs > 0) return null
  const [only] = added
  return added.length === 1 && only ? only.name : null
}

/**
 * Whether leaving or closing this session should register projects it may have scaffolded. A live root
 * session registers every time; an exited one only once (its exit, leaving it and closing it all lead
 * here), so a later refresh cannot supersede the one that reports the new project.
 */
export function claimRootRegistration(
  session: Pick<Session, 'id' | 'kind' | 'exited'>,
  handled: Set<string>
): boolean {
  if (session.kind !== 'root') return false
  if (!session.exited) return true
  if (handled.has(session.id)) return false
  handled.add(session.id)
  return true
}

/** Projects with a build still running (terminal open, not exited, final marker not yet seen). */
export function buildingProjectIds(sessions: readonly Session[]): ReadonlySet<string> {
  const ids = sessions
    .filter((s) => s.kind === 'build' && !s.exited && !s.buildDone)
    .flatMap((s) => (s.projectId === null ? [] : [s.projectId]))
  return new Set(ids)
}

/** Projects with a validation still running (terminal open, not exited, final marker not yet seen). */
export function validatingProjectIds(sessions: readonly Session[]): ReadonlySet<string> {
  const ids = sessions
    .filter((s) => s.kind === 'validate' && !s.exited && !s.buildDone)
    .flatMap((s) => (s.projectId === null ? [] : [s.projectId]))
  return new Set(ids)
}

/** Newest finished validation verdict per project (true = passed). Sessions without a final marker give no verdict. */
export function validationResults(sessions: readonly Session[]): ReadonlyMap<string, boolean> {
  const results = new Map<string, boolean>()
  for (const s of sessions) {
    if (s.kind === 'validate' && s.projectId !== null && s.buildDone) results.set(s.projectId, s.buildDone.ok)
  }
  return results
}

const MAX_TAB_TITLE = 60

/** Trimmed, length-capped tab title, or null when the input is blank. */
export function normalizeTabTitle(raw: string): string | null {
  const t = raw.trim().slice(0, MAX_TAB_TITLE).trim()
  return t === '' ? null : t
}

/**
 * One-shot guard for an inline rename: the first commit or cancel wins, so Esc followed by the
 * input's blur (or Enter followed by blur) can never apply the typed value afterwards.
 */
export function createRenameGuard(apply: (value: string) => void): {
  commit: (value: string) => void
  cancel: () => void
} {
  let settled = false
  return {
    commit: (value) => {
      if (settled) return
      settled = true
      apply(value)
    },
    cancel: () => {
      settled = true
    }
  }
}

type Listener = () => void

/** Module-level store so output arriving before a tab is visible is not lost. */
class TerminalStore {
  private sessions: Session[] = []
  private listeners = new Set<Listener>()
  private dataListeners = new Map<string, Set<(d: string) => void>>()
  private snapshot: readonly Session[] = []

  attach(api: AlterApi): () => void {
    const offData = api.onTerminalData(({ sessionId, data }) => {
      const s = this.sessions.find((x) => x.id === sessionId)
      if (!s) return
      s.chunks.push(data)
      this.dataListeners.get(sessionId)?.forEach((l) => l(data))
    })
    const offExit = api.onTerminalExit(({ sessionId, exitCode }) => {
      const s = this.sessions.find((x) => x.id === sessionId)
      if (s) {
        s.exited = true
        s.exitCode = exitCode
        this.emit()
      }
    })
    const offFinished = api.onBuildFinished(({ sessionId, ok }) => {
      const s = this.sessions.find((x) => x.id === sessionId)
      if (s && (s.kind === 'build' || s.kind === 'validate')) {
        s.buildDone = { ok }
        this.emit()
      }
    })
    return () => {
      offData()
      offExit()
      offFinished()
    }
  }

  add(s: Omit<Session, 'exited' | 'chunks' | 'renamed'>): void {
    this.sessions.push({ ...s, exited: false, chunks: [] })
    this.emit()
  }

  remove(id: string): void {
    this.sessions = this.sessions.filter((s) => s.id !== id)
    this.dataListeners.delete(id)
    this.emit()
  }

  /** Renames a session's tab; blank titles and unknown ids are ignored. */
  rename(id: string, title: string): void {
    const next = normalizeTabTitle(title)
    const s = this.sessions.find((x) => x.id === id)
    if (!s || next === null || next === s.title) return
    s.title = next
    s.renamed = true
    this.emit()
  }

  get(id: string): Session | undefined {
    return this.sessions.find((s) => s.id === id)
  }

  onData(id: string, l: (d: string) => void): () => void {
    const set = this.dataListeners.get(id) ?? new Set()
    set.add(l)
    this.dataListeners.set(id, set)
    return () => set.delete(l)
  }

  subscribe = (l: Listener): (() => void) => {
    this.listeners.add(l)
    return () => this.listeners.delete(l)
  }

  getSnapshot = (): readonly Session[] => this.snapshot

  private emit(): void {
    this.snapshot = [...this.sessions]
    this.listeners.forEach((l) => l())
  }
}

export const terminalStore = new TerminalStore()
