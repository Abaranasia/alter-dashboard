import { contextBridge, ipcRenderer } from 'electron'
import { CHANNELS, type AlterApi, type BuildFinishedEvent, type ScreenshotUpdatedEvent, type TerminalDataEvent, type TerminalExitEvent } from '../shared/ipc'

function subscribe<T>(channel: string, cb: (e: T) => void): () => void {
  const listener = (_: unknown, payload: T): void => cb(payload)
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}

const api: AlterApi = {
  getOverview: () => ipcRenderer.invoke(CHANNELS.overview),
  discoverProjects: () => ipcRenderer.invoke(CHANNELS.discoverProjects),
  openFolder: (projectId) => ipcRenderer.invoke(CHANNELS.openFolder, { projectId }),
  getGitStatus: (projectId) => ipcRenderer.invoke(CHANNELS.gitStatus, { projectId }),
  getOpenspec: (projectId) => ipcRenderer.invoke(CHANNELS.openspec, { projectId }),
  getRoadmap: (projectId) => ipcRenderer.invoke(CHANNELS.roadmap, { projectId }),
  getStandaloneBuild: (projectId) => ipcRenderer.invoke(CHANNELS.standaloneBuild, { projectId }),
  launchStandalone: (projectId) => ipcRenderer.invoke(CHANNELS.launchStandalone, { projectId }),
  getPluginBuild: (projectId) => ipcRenderer.invoke(CHANNELS.pluginBuild, { projectId }),
  getScreenshot: (projectId) => ipcRenderer.invoke(CHANNELS.screenshot, { projectId }),
  startTerminal: (projectId, task) => ipcRenderer.invoke(CHANNELS.terminalStart, { projectId, task }),
  startRootTerminal: () => ipcRenderer.invoke(CHANNELS.terminalStartRoot),
  startBuild: (projectId) => ipcRenderer.invoke(CHANNELS.terminalStartBuild, { projectId }),
  startValidate: (projectId) => ipcRenderer.invoke(CHANNELS.terminalStartValidate, { projectId }),
  sendInput: (sessionId, data) => ipcRenderer.send(CHANNELS.terminalInput, { sessionId, data }),
  resize: (sessionId, cols, rows) => ipcRenderer.send(CHANNELS.terminalResize, { sessionId, cols, rows }),
  kill: (sessionId) => ipcRenderer.send(CHANNELS.terminalKill, { sessionId }),
  onTerminalData: (cb) => subscribe<TerminalDataEvent>(CHANNELS.terminalData, cb),
  onTerminalExit: (cb) => subscribe<TerminalExitEvent>(CHANNELS.terminalExit, cb),
  onBuildFinished: (cb) => subscribe<BuildFinishedEvent>(CHANNELS.buildFinished, cb),
  onScreenshotUpdated: (cb) => subscribe<ScreenshotUpdatedEvent>(CHANNELS.screenshotUpdated, cb)
}

contextBridge.exposeInMainWorld('alter', api)
