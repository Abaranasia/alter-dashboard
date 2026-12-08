import type { GitStatusResult } from '../core/git'
import type { Project } from '../core/manifest'
import type { OverviewResult, ProjectOverview } from './ipc'

/** Renderer-facing overview entry: the build and validate blocks stay in main, only a boolean crosses IPC. */
export function toProjectOverview(project: Project, git: GitStatusResult): ProjectOverview {
  const { build, validate: _validate, ...rest } = project
  return { project: rest, git, canBuild: build !== undefined }
}

/** Immutable update of one project's git status; other entries keep their identity. */
export function replaceProjectGit(
  overview: OverviewResult | null,
  projectId: string,
  git: GitStatusResult
): OverviewResult | null {
  if (overview === null || !overview.ok) return overview
  if (!overview.projects.some((p) => p.project.id === projectId)) return overview
  return {
    ok: true,
    projects: overview.projects.map((p) => (p.project.id === projectId ? { ...p, git } : p))
  }
}

/** Monotonic reload signal for one card: grows whenever the global or its own counter is bumped. */
export function cardRefreshToken(globalToken: number, perCard: Record<string, number>, projectId: string): number {
  return globalToken + (perCard[projectId] ?? 0)
}
