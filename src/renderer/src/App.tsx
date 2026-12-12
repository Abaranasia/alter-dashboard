import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { OverviewResult, SimpleResult } from '../../shared/ipc'
import { applyDiscoveryNotice, discoveryMessage } from '../../shared/discoveryNotice'
import { createGeneration } from '../../shared/generation'
import { cardRefreshToken, replaceProjectGit } from '../../shared/overview'
import { ProjectCard } from './components/ProjectCard'
import { TerminalView } from './components/TerminalView'
import { buildingProjectIds, claimRootRegistration, countOtherLiveRootTabs, createRenameGuard, pickRootTabTitle, terminalStore, validatingProjectIds, validationResults } from './terminalStore'

const OVERVIEW = 'overview'

export function App() {
  const [overview, setOverview] = useState<OverviewResult | null>(null)
  const [loading, setLoading] = useState(false)
  const [tab, setTab] = useState<string>(OVERVIEW)
  const [renaming, setRenaming] = useState<string | null>(null)
  const renameGuard = useRef<ReturnType<typeof createRenameGuard> | null>(null)
  const [globalToken, setGlobalToken] = useState(0)
  const [cardTokens, setCardTokens] = useState<Record<string, number>>({})
  const [refreshing, setRefreshing] = useState<ReadonlySet<string>>(new Set())
  const [notice, setNotice] = useState<string | null>(null)
  const [cardErrors, setCardErrors] = useState<Record<string, string>>({})
  /** The discovery notice currently on screen, so a later empty refresh can clear it without touching other notices. */
  const discoveryShown = useRef<string | null>(null)
  const globalGen = useRef(createGeneration())
  const cardGens = useRef(new Map<string, ReturnType<typeof createGeneration>>())
  const sessions = useSyncExternalStore(terminalStore.subscribe, terminalStore.getSnapshot)
  const building = buildingProjectIds(sessions)
  const validating = validatingProjectIds(sessions)
  const verdicts = validationResults(sessions)

  const refresh = useCallback(async (onDiscovered?: (added: { id: string; name: string }[]) => void) => {
    const gen = globalGen.current.next()
    setLoading(true)
    setCardErrors({})
    setGlobalToken((t) => t + 1)
    try {
      // Discovery first so new projects show up in this very reload; it never blocks the refresh.
      try {
        const found = await window.alter.discoverProjects()
        // Projects were added even if a newer refresh superseded this one, so report them before the guard.
        if (found.ok) onDiscovered?.(found.added)
        if (!globalGen.current.isCurrent(gen)) return
        const message = discoveryMessage(found)
        // Capture the previous message first: the updater may run twice and must not depend on the ref changing.
        const previous = discoveryShown.current
        discoveryShown.current = message
        setNotice((current) => applyDiscoveryNotice(current, previous, message).notice)
      } catch {
        // Discovery is best effort.
      }
      const result = await window.alter.getOverview()
      if (globalGen.current.isCurrent(gen)) setOverview(result)
    } finally {
      if (globalGen.current.isCurrent(gen)) setLoading(false)
    }
  }, [])

  useEffect(() => {
    const detach = terminalStore.attach(window.alter)
    void refresh()
    return detach
  }, [refresh])

  /** Registers projects scaffolded from a root ('+') tab and names that tab after a single new project. */
  const registerFromRoot = useCallback(
    (sessionId: string): void => {
      void refresh((added) => {
        const others = countOtherLiveRootTabs(terminalStore.getSnapshot(), sessionId)
        const title = pickRootTabTitle(terminalStore.get(sessionId), added, others)
        if (title !== null) terminalStore.rename(sessionId, title)
      })
    },
    [refresh]
  )

  // A root session that exited may have scaffolded a project; claimRootRegistration handles each one once.
  const exitHandled = useRef(new Set<string>())
  useEffect(() => {
    for (const s of sessions) {
      if (s.exited && claimRootRegistration(s, exitHandled.current)) registerFromRoot(s.id)
    }
  }, [sessions, registerFromRoot])

  const showOverview = (): void => {
    const leaving = sessions.find((s) => s.id === tab)
    setTab(OVERVIEW)
    if (leaving && claimRootRegistration(leaving, exitHandled.current)) registerFromRoot(leaving.id)
  }

  /** Re-read one project only: its git status here, its openspec/roadmap via the card's token. */
  const refreshProject = useCallback(async (projectId: string) => {
    const cardGen = cardGens.current.get(projectId) ?? createGeneration()
    cardGens.current.set(projectId, cardGen)
    const mine = cardGen.next()
    const globalAtStart = globalGen.current.peek()
    const current = (): boolean => cardGen.isCurrent(mine) && globalGen.current.isCurrent(globalAtStart)
    setRefreshing((s) => new Set(s).add(projectId))
    setCardErrors(({ [projectId]: _drop, ...rest }) => rest)
    setCardTokens((t) => ({ ...t, [projectId]: (t[projectId] ?? 0) + 1 }))
    try {
      const git = await window.alter.getGitStatus(projectId)
      // A newer refresh (global, or of this same card) supersedes this response.
      if (current()) setOverview((o) => replaceProjectGit(o, projectId, git))
    } catch (e) {
      if (current()) {
        setCardErrors((c) => ({ ...c, [projectId]: e instanceof Error ? e.message : 'Refresh failed' }))
      }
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
    terminalStore.add({ id: r.sessionId, projectId: r.projectId, title: r.title, kind: 'agent' })
    setTab(r.sessionId)
  }

  /** Opens the agent in the plugins folder; main resolves the folder, the renderer sends nothing. */
  const openRootAgent = async (): Promise<void> => {
    setNotice(null)
    const r = await window.alter.startRootTerminal()
    if (!r.ok) {
      setNotice(r.error)
      return
    }
    terminalStore.add({ id: r.sessionId, projectId: null, title: r.title, kind: 'root' })
    setTab(r.sessionId)
  }

  /** Opens the build terminal like "Work with agent"; the card shows any failure itself. */
  const build = async (projectId: string): Promise<SimpleResult> => {
    const r = await window.alter.startBuild(projectId)
    if (!r.ok) return r
    terminalStore.add({ id: r.sessionId, projectId: r.projectId, title: r.title, kind: 'build' })
    setTab(r.sessionId)
    return { ok: true }
  }

  /** Opens the pluginval terminal like the build one; the card shows any failure itself. */
  const validate = async (projectId: string): Promise<SimpleResult> => {
    const r = await window.alter.startValidate(projectId)
    if (!r.ok) return r
    terminalStore.add({ id: r.sessionId, projectId: r.projectId, title: r.title, kind: 'validate' })
    setTab(r.sessionId)
    return { ok: true }
  }

  const openFolder = async (projectId: string): Promise<void> => {
    const r = await window.alter.openFolder(projectId)
    if (!r.ok) setNotice(r.error)
  }

  const startRename = (id: string): void => {
    renameGuard.current = createRenameGuard((value) => terminalStore.rename(id, value))
    setTab(id)
    setRenaming(id)
  }

  const finishRename = (value: string): void => {
    renameGuard.current?.commit(value)
    setRenaming(null)
  }

  const cancelRename = (): void => {
    renameGuard.current?.cancel()
    setRenaming(null)
  }

  const close = (id: string): void => {
    const closing = sessions.find((s) => s.id === id)
    window.alter.kill(id)
    terminalStore.remove(id)
    if (tab === id) setTab(OVERVIEW)
    // The tab is gone, so nothing gets renamed; the project is still registered.
    if (closing && claimRootRegistration(closing, exitHandled.current)) registerFromRoot(id)
  }

  return (
    <div className="app">
      <nav className="tabs">
        <button className={tab === OVERVIEW ? 'tab active' : 'tab'} onClick={showOverview}>
          Overview
        </button>
        {sessions.map((s) => (
          <span key={s.id} className={tab === s.id ? 'tab active' : 'tab'}>
            {renaming === s.id ? (
              <input
                className="tab-rename"
                aria-label="Tab name"
                autoFocus
                defaultValue={s.title}
                maxLength={60}
                onFocus={(e) => e.currentTarget.select()}
                onBlur={(e) => finishRename(e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') finishRename(e.currentTarget.value)
                  else if (e.key === 'Escape') cancelRename()
                }}
              />
            ) : (
              <button
                className="tab-label"
                title="Double-click to rename"
                onClick={() => setTab(s.id)}
                onDoubleClick={() => startRename(s.id)}
              >
                {s.title}
                {s.exited ? ` (exited ${s.exitCode ?? ''})` : ''}
              </button>
            )}
            <button className="tab-close" title="Close and kill session" onClick={() => close(s.id)}>
              x
            </button>
          </span>
        ))}
        <button
          className="tab-add"
          title="New agent terminal in the plugins folder"
          aria-label="New agent terminal in the plugins folder"
          onClick={() => void openRootAgent()}
        >
          +
        </button>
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
                  refreshError={cardErrors[item.project.id] ?? null}
                  onRefresh={(id) => void refreshProject(id)}
                  onWork={(id) => void work(id)}
                  building={building.has(item.project.id)}
                  onBuild={build}
                  validating={validating.has(item.project.id)}
                  validationResult={verdicts.get(item.project.id) ?? null}
                  onValidate={validate}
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
