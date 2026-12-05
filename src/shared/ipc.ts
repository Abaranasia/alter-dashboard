import type { GitStatusResult } from '../core/git'
import type { Project } from '../core/manifest'

/** Allowlisted IPC channels. Anything else is rejected by the preload bridge. */
export const CHANNELS = {
  overview: 'projects:overview',
  openFolder: 'projects:openFolder',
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
  startTerminal(projectId: string, task?: string): Promise<StartResult>
  sendInput(sessionId: string, data: string): void
  resize(sessionId: string, cols: number, rows: number): void
  kill(sessionId: string): void
  onTerminalData(cb: (e: TerminalDataEvent) => void): () => void
  onTerminalExit(cb: (e: TerminalExitEvent) => void): () => void
}
