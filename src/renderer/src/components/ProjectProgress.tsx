import { useEffect, useState } from 'react'
import type { OpenspecReadResult, RoadmapReadResult } from '../../../shared/ipc'

type Loaded = { openspec: OpenspecReadResult; roadmap: RoadmapReadResult }

function Bar(props: { label: string; done: number; total: number }) {
  const pct = props.total > 0 ? Math.round((props.done / props.total) * 100) : 0
  return (
    <div className="bar-row">
      <span className="bar-label">{props.label}</span>
      <progress
        className="bar"
        value={props.done}
        max={Math.max(props.total, 1)}
        aria-label={`${props.label}: ${props.done} of ${props.total} done`}
      />
      <span className="bar-count">
        {props.done}/{props.total} ({pct}%)
      </span>
    </div>
  )
}

/** Compact openspec + roadmap summary. The renderer only passes the project id; main resolves paths. */
export function ProjectProgress(props: { projectId: string; refreshToken: number }) {
  const [data, setData] = useState<Loaded | null>(null)
  const [failure, setFailure] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    setFailure(null)
    Promise.all([window.alter.getOpenspec(props.projectId), window.alter.getRoadmap(props.projectId)])
      .then(([openspec, roadmap]) => {
        if (!cancelled) setData({ openspec, roadmap })
      })
      .catch((e: unknown) => {
        if (!cancelled) setFailure(e instanceof Error ? e.message : 'Failed to load progress')
      })
    return () => {
      cancelled = true
    }
  }, [props.projectId, props.refreshToken])

  if (failure) return <p className="error">{failure}</p>
  if (data === null) return <p className="muted" role="status">Loading progress...</p>

  const { openspec, roadmap } = data
  return (
    <section className="progress" aria-label="Project progress">
      <h3>OpenSpec</h3>
      {!openspec.ok ? (
        <p className="error">{openspec.error}</p>
      ) : !openspec.present ? (
        <p className="muted">No openspec folder</p>
      ) : (
        <>
          {openspec.activeChanges.length === 0 ? (
            <p className="muted">No active changes</p>
          ) : (
            <ul className="changes">
              {openspec.activeChanges.map((c) => (
                <li key={c.name}>
                  {c.progress ? (
                    <Bar label={c.name} done={c.progress.done} total={c.progress.total} />
                  ) : (
                    <div className="bar-row">
                      <span className="bar-label">{c.name}</span>
                      <span className="muted">no tasks yet</span>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
          <p className="muted">{openspec.archived.count} archived</p>
        </>
      )}

      <h3>Roadmap</h3>
      {!roadmap.ok ? (
        <p className="error">{roadmap.error}</p>
      ) : !roadmap.present ? (
        <p className="muted">No roadmap</p>
      ) : roadmap.total === 0 ? (
        <p className="muted">Roadmap has no checklist items</p>
      ) : (
        <Bar label="Overall" done={roadmap.done} total={roadmap.total} />
      )}
    </section>
  )
}
