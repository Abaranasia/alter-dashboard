import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import type { OverviewResult } from '../../shared/ipc'
import { cardRefreshToken, replaceProjectGit } from '../../shared/overview'
import { ProjectCard } from './components/ProjectCard'
import { TerminalView } from './components/TerminalView'
import { terminalStore } from './terminalStore'

const OVERVIEW = 'overview'

export function App() {
  const [overview, setOverview] = useState<OverviewResult | null>(null)
  const [loading, setLoading] = useState(false)
  const [tab, setTab] = useState<string>(OVERVIEW)
  const [globalToken, setGlobalToken] = useState(0)
  const [cardTokens, setCardTokens] = useState<Record<string, number>>({})
  const [refreshing, setRefreshing] = useState<ReadonlySet<string>>(new Set())
  const [notice, setNotice] = useState<string | null>(null)
  const sessions = useSyncExternalStore(terminalStore.subscribe, terminalStore.getSnapshot)

  const refresh = useCallback(async () => {
    setLoading(true)
    setGlobalToken((t) => t + 1)
    try {
      setOverview(await window.alter.getOverview())
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    const detach = terminalStore.attach(window.alter)
    void refresh()
    return detach
  }, [refresh])

  /** Re-read one project only: its git status here, its openspec/roadmap via the card's token. */
  const refreshProject = useCallback(async (projectId: string) => {
    setRefreshing((s) => new Set(s).add(projectId))
    setCardTokens((t) => ({ ...t, [projectId]: (t[projectId] ?? 0) + 1 }))
    try {
      const git = await window.alter.getGitStatus(projectId)
      setOverview((o) => replaceProjectGit(o, projectId, git))
    } finally {
      setRefreshing((s) => {
        const next = new Set(s)
        next.delete(projectId)
        return next
      })
    }
  }, [])

  const work = async (projectId: string): Promise<void> => {
    setNotice(null)
    const r = await window.alter.startTerminal(projectId)
    if (!r.ok) {
      setNotice(r.error)
      return
    }
    terminalStore.add({ id: r.sessionId, projectId: r.projectId, title: r.title })
    setTab(r.sessionId)
  }

  const openFolder = async (projectId: string): Promise<void> => {
    const r = await window.alter.openFolder(projectId)
    if (!r.ok) setNotice(r.error)
  }

  const close = (id: string): void => {
    window.alter.kill(id)
    terminalStore.remove(id)
    if (tab === id) setTab(OVERVIEW)
  }

  return (
    <div className="app">
      <nav className="tabs">
        <button className={tab === OVERVIEW ? 'tab active' : 'tab'} onClick={() => setTab(OVERVIEW)}>
          Overview
        </button>
        {sessions.map((s) => (
          <span key={s.id} className={tab === s.id ? 'tab active' : 'tab'}>
            <button className="tab-label" onClick={() => setTab(s.id)}>
              {s.title}
              {s.exited ? ` (exited ${s.exitCode ?? ''})` : ''}
            </button>
            <button className="tab-close" title="Close and kill session" onClick={() => close(s.id)}>
              x
            </button>
          </span>
        ))}
      </nav>

      {notice && (
        <div className="notice" onClick={() => setNotice(null)}>
          {notice}
        </div>
      )}

      <main className="content">
        <section style={{ display: tab === OVERVIEW ? 'block' : 'none' }}>
          <div className="toolbar">
            <h1>Projects</h1>
            <button onClick={() => void refresh()} disabled={loading}>
              {loading ? 'Refreshing...' : 'Refresh'}
            </button>
          </div>
          {overview === null && <p className="muted">Loading...</p>}
          {overview && !overview.ok && <pre className="error">{overview.error}</pre>}
          {overview?.ok && (
            <div className="grid">
              {overview.projects.map((item) => (
                <ProjectCard
                  key={item.project.id}
                  item={item}
                  refreshToken={cardRefreshToken(globalToken, cardTokens, item.project.id)}
                  refreshing={refreshing.has(item.project.id)}
                  onRefresh={(id) => void refreshProject(id)}
                  onWork={(id) => void work(id)}
                  onOpenFolder={(id) => void openFolder(id)}
                />
              ))}
            </div>
          )}
        </section>
        {sessions.map((s) => (
          <TerminalView key={s.id} sessionId={s.id} active={tab === s.id} />
        ))}
      </main>
    </div>
  )
}
