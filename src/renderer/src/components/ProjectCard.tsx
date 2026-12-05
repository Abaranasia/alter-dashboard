import type { ProjectOverview } from '../../../shared/ipc'
import { ProjectProgress } from './ProjectProgress'

function formatDate(iso: string): string {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString()
}

export function ProjectCard(props: {
  item: ProjectOverview
  refreshKey: unknown
  onWork: (projectId: string) => void
  onOpenFolder: (projectId: string) => void
}) {
  const { project, git } = props.item
  return (
    <article className="card">
      <header className="card-head">
        <h2>{project.name}</h2>
        <span className={`badge stage-${project.stage}`}>{project.stage}</span>
      </header>
      <div className="meta">
        {project.formats.join(' / ')} - {project.buildSystem}
      </div>

      {git.ok ? (
        <dl className="git">
          <dt>Version</dt>
          <dd>{git.tag ?? 'untagged'}</dd>
          <dt>Branch</dt>
          <dd>
            {git.branch}
            {git.detached ? ' (detached)' : ''}{' '}
            {git.dirty ? (
              <span className="dirty" title={`${git.changedFiles} changed files`}>
                {'\u25CF'} {git.changedFiles} changed
              </span>
            ) : (
              <span className="clean">clean</span>
            )}
          </dd>
          <dt>Last commit</dt>
          <dd>
            {git.lastCommit ? (
              <>
                <code>{git.lastCommit.hash}</code> {git.lastCommit.subject}{' '}
                <span className="muted">({formatDate(git.lastCommit.date)})</span>
              </>
            ) : (
              <span className="muted">no commits yet</span>
            )}
          </dd>
        </dl>
      ) : (
        <p className="error">{git.error}</p>
      )}

      {git.ok && (
        <section className="features">
          <h3>Latest features</h3>
          {git.latestFeatures.length === 0 ? (
            <p className="muted">None found</p>
          ) : (
            <ul>
              {git.latestFeatures.map((f, i) => (
                <li key={i}>{f}</li>
              ))}
            </ul>
          )}
        </section>
      )}

      <ProjectProgress projectId={project.id} refreshKey={props.refreshKey} />

      <div className="placeholder">Screenshots coming soon</div>

      <footer className="actions">
        <button className="primary" onClick={() => props.onWork(project.id)}>
          Work with agent
        </button>
        <button onClick={() => props.onOpenFolder(project.id)}>Open folder</button>
      </footer>
    </article>
  )
}
