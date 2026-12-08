import type { AlterApi } from '../../shared/ipc'

export interface Session {
  id: string
  /** Null for the root agent session, which belongs to the plugins folder rather than a project. */
  projectId: string | null
  title: string
  /** 'build' sessions run the manifest build and block further builds for the project; 'root' runs the agent in the plugins folder. */
  kind: 'agent' | 'build' | 'root'
  exited: boolean
  exitCode?: number
  /** Set when a build terminal printed its final marker; the terminal itself stays open. */
  buildDone?: { ok: boolean }
  /** Output received so far; replayed when the xterm view mounts. */
  chunks: string[]
}

/** Projects with a build still running (terminal open, not exited, final marker not yet seen). */
export function buildingProjectIds(sessions: readonly Session[]): ReadonlySet<string> {
  const ids = sessions
    .filter((s) => s.kind === 'build' && !s.exited && !s.buildDone)
    .flatMap((s) => (s.projectId === null ? [] : [s.projectId]))
  return new Set(ids)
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
      if (s && s.kind === 'build') {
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

  add(s: Omit<Session, 'exited' | 'chunks'>): void {
    this.sessions.push({ ...s, exited: false, chunks: [] })
    this.emit()
  }

  remove(id: string): void {
    this.sessions = this.sessions.filter((s) => s.id !== id)
    this.dataListeners.delete(id)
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
