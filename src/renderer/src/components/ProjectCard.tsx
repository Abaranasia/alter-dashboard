import type { ProjectOverview, SimpleResult } from '../../../shared/ipc'
import { ProjectScreenshot } from './ProjectScreenshot'
import { ProjectProgress } from './ProjectProgress'
import { StandaloneBuild } from './StandaloneBuild'
import { PluginValidation } from './PluginValidation'

function formatDate(iso: string): string {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString()
}

export function ProjectCard(props: {
  item: ProjectOverview
  /** Bumped by the parent whenever this card's progress data should be re-read. */
  refreshToken: number
  refreshing: boolean
  /** Last per-card refresh failure, if any. */
  refreshError?: string | null
  onRefresh: (projectId: string) => void
  onWork: (projectId: string) => void
  onOpenFolder: (projectId: string) => void
  /** True while a build is in progress for this project (cleared when it finishes, exits or its tab closes). */
  building: boolean
  onBuild: (projectId: string) => Promise<SimpleResult>
  /** True while a pluginval run is in progress for this project. */
  validating: boolean
  /** Newest finished validation verdict (true = passed); null when none finished in this session. */
  validationResult: boolean | null
  onValidate: (projectId: string) => Promise<SimpleResult>
}) {
  const { project, git, canBuild } = props.item
  return (
    <article className="card">
      <header className="card-head">
        <h2>{project.name}</h2>
        <div className="card-head-right">
          <span className={`badge stage-${project.stage}`}>{project.stage}</span>
          <button
            type="button"
            className="icon-btn"
            aria-label={`Refresh ${project.name}`}
            title={`Refresh ${project.name}`}
            disabled={props.refreshing}
            aria-busy={props.refreshing}
            onClick={() => props.onRefresh(project.id)}
          >
            <span className={props.refreshing ? 'spin' : undefined} aria-hidden="true">
              {'↻'}
            </span>
          </button>
        </div>
      </header>

      <ProjectScreenshot projectId={project.id} projectName={project.name} refreshToken={props.refreshToken} />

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

      {props.refreshError && (
        <p className="error" role="alert">
          {props.refreshError}
        </p>
      )}

      <ProjectProgress projectId={project.id} refreshToken={props.refreshToken} />

      <footer className="actions">
        <button className="primary" onClick={() => props.onWork(project.id)}>
          Work with agent
        </button>
        <button onClick={() => props.onOpenFolder(project.id)}>Open folder</button>
      </footer>

      <StandaloneBuild
        projectId={project.id}
        projectName={project.name}
        refreshToken={props.refreshToken}
        canBuild={canBuild}
        building={props.building}
        onBuild={props.onBuild}
      />

      <PluginValidation
        projectId={project.id}
        projectName={project.name}
        refreshToken={props.refreshToken}
        building={props.building}
        validating={props.validating}
        result={props.validationResult}
        onValidate={props.onValidate}
      />
    </article>
  )
}
