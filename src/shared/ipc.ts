import type { GitStatusResult } from '../core/git'
import type { Project } from '../core/manifest'
import type { OpenspecResult } from '../core/openspec'
import type { RoadmapResult } from '../core/roadmap'

/** Allowlisted IPC channels. Anything else is rejected by the preload bridge. */
export const CHANNELS = {
  overview: 'projects:overview',
  openFolder: 'projects:openFolder',
  openspec: 'projects:openspec',
  roadmap: 'projects:roadmap',
  gitStatus: 'projects:gitStatus',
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
  startTerminal(projectId: string, task?: string): Promise<StartResult>
  sendInput(sessionId: string, data: string): void
  resize(sessionId: string, cols: number, rows: number): void
  kill(sessionId: string): void
  onTerminalData(cb: (e: TerminalDataEvent) => void): () => void
  onTerminalExit(cb: (e: TerminalExitEvent) => void): () => void
}
