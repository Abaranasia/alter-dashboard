import type { GitStatusResult } from '../core/git'
import type { Project } from '../core/manifest'
import type { OpenspecResult } from '../core/openspec'
import type { RoadmapResult } from '../core/roadmap'
import type { StandaloneResult } from '../core/standaloneBuild'

/** Allowlisted IPC channels. Anything else is rejected by the preload bridge. */
export const CHANNELS = {
  overview: 'projects:overview',
  openFolder: 'projects:openFolder',
  openspec: 'projects:openspec',
  roadmap: 'projects:roadmap',
  gitStatus: 'projects:gitStatus',
  standaloneBuild: 'projects:standaloneBuild',
  launchStandalone: 'projects:launchStandalone',
  terminalStart: 'terminal:start',
  terminalInput: 'terminal:input',
  terminalResize: 'terminal:resize',
  terminalKill: 'terminal:kill',
  terminalData: 'terminal:data',
  terminalExit: 'terminal:exit'
} as const

export interface ProjectOverview {
  project: Project
  git: GitStatusResult
}
export type OverviewResult =
  | { ok: true; projects: ProjectOverview[] }
  | { ok: false; error: string }

/** Read results carry the core reader result as-is, or a transport-level error. */
export type OpenspecReadResult = OpenspecResult
export type RoadmapReadResult = RoadmapResult

/** Display-only build info: the exe path never leaves the main process. */
export type StandaloneBuildResult =
  | { ok: true; present: false }
  | { ok: true; present: true; builtAt: string; config: string }
  | { ok: false; error: string }
export function toStandaloneBuildResult(r: StandaloneResult): StandaloneBuildResult {
  return r.ok && r.present ? { ok: true, present: true, builtAt: r.builtAt, config: r.config } : r
}

export type StartResult =
  | { ok: true; sessionId: string; projectId: string; title: string }
  | { ok: false; error: string }
export type SimpleResult = { ok: true } | { ok: false; error: string }

export interface TerminalDataEvent {
  sessionId: string
  data: string
}
export interface TerminalExitEvent {
  sessionId: string
  exitCode: number
}

/** The API exposed on `window.alter` by the preload script. */
export interface AlterApi {
  getOverview(): Promise<OverviewResult>
  openFolder(projectId: string): Promise<SimpleResult>
  getGitStatus(projectId: string): Promise<GitStatusResult>
  getOpenspec(projectId: string): Promise<OpenspecReadResult>
  getRoadmap(projectId: string): Promise<RoadmapReadResult>
  getStandaloneBuild(projectId: string): Promise<StandaloneBuildResult>
  launchStandalone(projectId: string): Promise<SimpleResult>
  startTerminal(projectId: string, task?: string): Promise<StartResult>
  sendInput(sessionId: string, data: string): void
  resize(sessionId: string, cols: number, rows: number): void
  kill(sessionId: string): void
  onTerminalData(cb: (e: TerminalDataEvent) => void): () => void
  onTerminalExit(cb: (e: TerminalExitEvent) => void): () => void
}
