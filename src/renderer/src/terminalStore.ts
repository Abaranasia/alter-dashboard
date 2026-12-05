import type { AlterApi } from '../../shared/ipc'

export interface Session {
  id: string
  projectId: string
  title: string
  exited: boolean
  exitCode?: number
  /** Output received so far; replayed when the xterm view mounts. */
  chunks: string[]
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
    return () => {
      offData()
      offExit()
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
