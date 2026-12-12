import type { GitStatusResult } from '../core/git'
import type { Project } from '../core/manifest'
import type { OpenspecResult } from '../core/openspec'
import type { RoadmapResult } from '../core/roadmap'
import type { ScreenshotResult as CoreScreenshotResult } from '../core/screenshot'
import type { StandaloneResult } from '../core/standaloneBuild'
import type { Vst3Result } from '../core/vst3Build'

/** Allowlisted IPC channels. Anything else is rejected by the preload bridge. */
export const CHANNELS = {
  overview: 'projects:overview',
  discoverProjects: 'projects:discover',
  openFolder: 'projects:openFolder',
  openspec: 'projects:openspec',
  roadmap: 'projects:roadmap',
  gitStatus: 'projects:gitStatus',
  standaloneBuild: 'projects:standaloneBuild',
  launchStandalone: 'projects:launchStandalone',
  pluginBuild: 'projects:pluginBuild',
  screenshot: 'projects:screenshot',
  terminalStartBuild: 'terminal:startBuild',
  terminalStartValidate: 'terminal:startValidate',
  terminalStart: 'terminal:start',
  terminalStartRoot: 'terminal:startRoot',
  terminalInput: 'terminal:input',
  terminalResize: 'terminal:resize',
  terminalKill: 'terminal:kill',
  terminalData: 'terminal:data',
  terminalExit: 'terminal:exit',
  buildFinished: 'build:finished',
  screenshotUpdated: 'screenshot:updated'
} as const

/** Manifest project as the renderer sees it: no build/validate blocks (commands and tool paths never leave main). */
export type PublicProject = Omit<Project, 'build' | 'validate'>
export interface ProjectOverview {
  project: PublicProject
  git: GitStatusResult
  /** True when plugins.yaml defines a `build` block for this project. */
  canBuild: boolean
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

/** Display-only info about the newest built .vst3: its path never leaves the main process. */
export type PluginBuildResult = StandaloneBuildResult
export function toPluginBuildResult(r: Vst3Result): PluginBuildResult {
  return r.ok && r.present ? { ok: true, present: true, builtAt: r.builtAt, config: r.config } : r
}

export type StartResult =
  | { ok: true; sessionId: string; projectId: string; title: string }
  | { ok: false; error: string }
/** Root agent session: no project, and the folder it runs in never leaves main. */
export type StartRootResult = { ok: true; sessionId: string; title: string } | { ok: false; error: string }
/** Stored screenshot of the project's standalone as a data: URL (the file path never leaves main). */
export type ScreenshotResult = CoreScreenshotResult
/** Sent when a capture finished or failed; the card re-fetches. Carries only the id. */
export interface ScreenshotUpdatedEvent {
  projectId: string
}

/** Projects appended to plugins.yaml by discovery; the folder and file paths never leave main. */
export type DiscoverProjectsResult =
  | { ok: true; added: { id: string; name: string }[] }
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
/** Sent once when a build or validate terminal prints its final marker line. No paths or output text. */
export interface BuildFinishedEvent {
  sessionId: string
  ok: boolean
}

/** The API exposed on `window.alter` by the preload script. */
export interface AlterApi {
  getOverview(): Promise<OverviewResult>
  /** Adds untracked project folders from the plugins folder to plugins.yaml; no arguments, main resolves everything. */
  discoverProjects(): Promise<DiscoverProjectsResult>
  openFolder(projectId: string): Promise<SimpleResult>
  getGitStatus(projectId: string): Promise<GitStatusResult>
  getOpenspec(projectId: string): Promise<OpenspecReadResult>
  getRoadmap(projectId: string): Promise<RoadmapReadResult>
  getStandaloneBuild(projectId: string): Promise<StandaloneBuildResult>
  launchStandalone(projectId: string): Promise<SimpleResult>
  getPluginBuild(projectId: string): Promise<PluginBuildResult>
  getScreenshot(projectId: string): Promise<ScreenshotResult>
  startTerminal(projectId: string, task?: string): Promise<StartResult>
  /** Opens the agent in the plugins folder; no arguments, main resolves the folder. */
  startRootTerminal(): Promise<StartRootResult>
  /** Runs the manifest-defined build in a new terminal session; only the id is sent. */
  startBuild(projectId: string): Promise<StartResult>
  /** Runs pluginval on the newest built .vst3 in a new terminal session; only the id is sent. */
  startValidate(projectId: string): Promise<StartResult>
  sendInput(sessionId: string, data: string): void
  resize(sessionId: string, cols: number, rows: number): void
  kill(sessionId: string): void
  onTerminalData(cb: (e: TerminalDataEvent) => void): () => void
  onTerminalExit(cb: (e: TerminalExitEvent) => void): () => void
  onBuildFinished(cb: (e: BuildFinishedEvent) => void): () => void
  onScreenshotUpdated(cb: (e: ScreenshotUpdatedEvent) => void): () => void
}
