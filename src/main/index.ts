import { app, BrowserWindow, ipcMain, shell, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile, realpath, rename, writeFile, unlink } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { readGitStatus, type GitRunner } from '../core/git'
import { readOpenspec } from '../core/openspec'
import { readRoadmap } from '../core/roadmap'
import { findLatestStandalone, launchLatestStandalone } from '../core/standaloneBuild'
import { findLatestVst3, resolveVst3ForValidation } from '../core/vst3Build'
import { resolvePluginsRoot } from '../core/pluginsRoot'
import { discoverAndPersist, listUntrackedBuildable } from '../core/discoverProjects'
import { createDiscoveryReport } from '../core/discoveryReport'
import { RootHandover } from '../core/rootHandover'
import { loadManifest, type Project } from '../core/manifest'
import { CHANNELS, toPluginBuildResult, toStandaloneBuildResult, type PluginBuildResult, type StandaloneBuildResult, type OpenspecReadResult, type DiscoverProjectsResult, type OverviewResult, type RoadmapReadResult, type SimpleResult, type StartResult, type StartRootResult } from '../shared/ipc'
import type { ScreenshotResult } from '../shared/ipc'
import type { GitStatusResult } from '../core/git'
import { toProjectOverview } from '../shared/overview'
import { inputPayload, killPayload, openFolderPayload, projectReadPayload, resizePayload, startPayload } from '../shared/schemas'
import { nodeFs } from './nodeFs'
import { spawnDetached } from './spawnDetached'
import { PtySessions } from './sessions'
import { BuildGuard, teardownSessions } from './buildGuard'
import { shouldTeardownOnNavigation } from './rendererLifecycle'
import { buildBuildPlan, checkBuildTarget, isInside } from './buildCommand'
import { buildAgentPlan, buildRootAgentPlan } from './terminalCommand'
import { claudeProjectsDir, copyTranscript } from './nodeTranscripts'
import { createQuitGate } from './quitGate'
import { buildValidatePlan } from './validateCommand'
import { locatePluginval } from '../core/pluginvalLocator'
import { nodeLocatorPorts } from './pluginvalPorts'
import { VALIDATE_MARKERS } from './buildCompletion'
import { runPtySmoke } from './smoke'
import { CaptureGate, runScreenshotCapture } from '../core/screenshot'
import { CAPTURE_OPTIONS, readScreenshot, realCaptureDeps } from './screenshotCapture'

const execFileAsync = promisify(execFile)

/** Real GitRunner: execFile with an argument array, never a shell string. */
const git: GitRunner = async (cwd, args) => {
  const { stdout } = await execFileAsync('git', ['-C', cwd, ...args], {
    windowsHide: true,
    maxBuffer: 10 * 1024 * 1024,
    timeout: 15_000
  })
  return stdout
}

const manifestPath = (): string => join(app.getAppPath(), 'plugins.yaml')
const loadProjects = () => loadManifest(manifestPath(), (p) => readFile(p, 'utf8'))

/** Reads plugins.yaml and replaces it atomically (temp file in the same folder, then rename). */
const manifestIo = {
  read: () => readFile(manifestPath(), 'utf8'),
  write: async (text: string): Promise<void> => {
    const target = manifestPath()
    const tmp = `${target}.${process.pid}.tmp`
    try {
      await writeFile(tmp, text, 'utf8')
      await rename(tmp, target)
    } catch (err) {
      await unlink(tmp).catch(() => undefined)
      throw err
    }
  }
}

async function findProject(id: string): Promise<Project | null> {
  const m = await loadProjects()
  return m.ok ? (m.manifest.projects.find((p) => p.id === id) ?? null) : null
}

const discovery = createDiscoveryReport(() => discoverAndPersist({ fs: nodeFs, manifest: manifestIo }))
const rootHandover = new RootHandover({
  projectsDir: claudeProjectsDir(process.env, homedir()),
  fs: nodeFs,
  copy: copyTranscript,
  discover: discovery.discover,
  loadProjects: async () => {
    const m = await loadProjects()
    if (!m.ok) throw new Error(m.error)
    return m.manifest.projects
  },
  onError: (error) => console.error('[root-handover] failed:', error)
})
/** Longest a quit waits for a root conversation to be handed over. */
const HANDOVER_QUIT_TIMEOUT_MS = 3000

let mainWindow: BrowserWindow | null = null
const builds = new BuildGuard()
/** Sibling guard for pluginval runs: same one-at-a-time rule per project, validation markers. */
const validations = new BuildGuard(VALIDATE_MARKERS)
const captures = new CaptureGate()
/** Aborted on quit so a pending capture stops (kills its PowerShell helper). */
const captureAbort = new AbortController()
const screenshotDir = (): string => join(app.getPath('userData'), 'screenshots')
/** Main-frame document navigations started so far; the first one is the initial load. */
let documentsStarted = 0
/** Sends to the renderer unless the window is gone (ptys may emit while the window is closing). */
function sendToRenderer(channel: string, payload: unknown): void {
  const wc = mainWindow?.webContents
  if (wc && !wc.isDestroyed()) wc.send(channel, payload)
}
const sessions = new PtySessions({
  data: (sessionId, data) => {
    sendToRenderer(CHANNELS.terminalData, { sessionId, data })
    const done = builds.feed(sessionId, data) ?? validations.feed(sessionId, data)
    if (done) {
      // Build finished: the slot is already free; the pty stays open so the user can read the output.
      sendToRenderer(CHANNELS.buildFinished, { sessionId, ok: done.ok })
    }
  },
  exit: (sessionId, exitCode) => {
    builds.end(sessionId)
    validations.end(sessionId)
    void rootHandover.end(sessionId)
    sendToRenderer(CHANNELS.terminalExit, { sessionId, exitCode })
  }
})

/** Only accept IPC from our own window's top frame. */
function trusted(e: IpcMainEvent | IpcMainInvokeEvent): boolean {
  return mainWindow !== null && e.sender === mainWindow.webContents && e.senderFrame === mainWindow.webContents.mainFrame
}

/**
 * Read-only per-project channel: checks the sender, validates {projectId} with zod and
 * resolves the path from the manifest. The renderer never supplies a path.
 */
function handleProjectRead<T extends { ok: boolean }>(
  channel: string,
  fail: (error: string) => T,
  read: (project: Project) => Promise<T>
): void {
  ipcMain.handle(channel, async (e, raw): Promise<T> => {
    if (!trusted(e)) return fail('untrusted sender')
    const parsed = projectReadPayload.safeParse(raw)
    if (!parsed.success) return fail('invalid payload')
    const project = await findProject(parsed.data.projectId)
    if (!project) return fail('unknown project')
    return read(project)
  })
}

function registerIpc(): void {
  ipcMain.handle(CHANNELS.overview, async (e): Promise<OverviewResult> => {
    if (!trusted(e)) return { ok: false, error: 'untrusted sender' }
    const m = await loadProjects()
    if (!m.ok) return { ok: false, error: m.error }
    const projects = await Promise.all(
      m.manifest.projects.map(async (project) =>
        toProjectOverview(project, await readGitStatus(project.path, { git, pathExists: existsSync }))
      )
    )
    return { ok: true, projects }
  })

  // Global refresh: no renderer input; main scans the plugins folder and appends untracked projects to plugins.yaml.
  // Overlapping calls (a double-clicked refresh, a root handover) share one run so they never race on the same temp file.
  ipcMain.handle(CHANNELS.discoverProjects, async (e): Promise<DiscoverProjectsResult> => {
    if (!trusted(e)) return { ok: false, error: 'untrusted sender' }
    return discovery.report()
  })

  ipcMain.handle(CHANNELS.openFolder, async (e, raw): Promise<SimpleResult> => {
    if (!trusted(e)) return { ok: false, error: 'untrusted sender' }
    const parsed = openFolderPayload.safeParse(raw)
    if (!parsed.success) return { ok: false, error: 'invalid payload' }
    const project = await findProject(parsed.data.projectId)
    if (!project) return { ok: false, error: 'unknown project' }
    const err = await shell.openPath(project.path)
    return err ? { ok: false, error: err } : { ok: true }
  })

  handleProjectRead<OpenspecReadResult>(
    CHANNELS.openspec,
    (error) => ({ ok: false, error }),
    (project) => readOpenspec(project.path, { fs: nodeFs })
  )

  handleProjectRead<RoadmapReadResult>(
    CHANNELS.roadmap,
    (error) => ({ ok: false, error }),
    (project) => readRoadmap(project.path, { fs: nodeFs })
  )

  handleProjectRead<GitStatusResult>(
    CHANNELS.gitStatus,
    (error) => ({ ok: false, code: 'git-failed', error }),
    (project) => readGitStatus(project.path, { git, pathExists: existsSync })
  )

  handleProjectRead<StandaloneBuildResult>(
    CHANNELS.standaloneBuild,
    (error) => ({ ok: false, error }),
    async (project) => toStandaloneBuildResult(await findLatestStandalone(project.path, nodeFs))
  )

  handleProjectRead<PluginBuildResult>(
    CHANNELS.pluginBuild,
    (error) => ({ ok: false, error }),
    async (project) => toPluginBuildResult(await findLatestVst3(project.path, nodeFs))
  )

  handleProjectRead<SimpleResult>(
    CHANNELS.launchStandalone,
    (error) => ({ ok: false, error }),
    async (project) => {
      const r = await launchLatestStandalone(project.path, { fs: nodeFs, spawn: spawnDetached, isInside })
      if (!r.ok) return r
      // Fire-and-forget: capture never blocks or fails the launch. Only the pid we just spawned is used.
      const pid = r.pid
      if (pid !== undefined && !captureAbort.signal.aborted) {
        captures.tryRun(project.id, async () => {
          await runScreenshotCapture(
            project.id,
            pid,
            realCaptureDeps({
              dir: screenshotDir(),
              signal: captureAbort.signal,
              notify: (projectId) => sendToRenderer(CHANNELS.screenshotUpdated, { projectId })
            }),
            CAPTURE_OPTIONS
          )
        })
      }
      return { ok: true }
    }
  )

  handleProjectRead<ScreenshotResult>(
    CHANNELS.screenshot,
    (error) => ({ ok: false, error }),
    (project) => readScreenshot(screenshotDir(), project.id)
  )

  ipcMain.handle(CHANNELS.terminalStart, async (e, raw): Promise<StartResult> => {
    if (!trusted(e)) return { ok: false, error: 'untrusted sender' }
    const parsed = startPayload.safeParse(raw)
    if (!parsed.success) return { ok: false, error: 'invalid payload' }
    const project = await findProject(parsed.data.projectId)
    if (!project) return { ok: false, error: 'unknown project' }
    if (!existsSync(project.path)) return { ok: false, error: `Path does not exist: ${project.path}` }
    // A root session may hold the conversation that created this project; bring it over first.
    await rootHandover.beforeProjectStart(project.id)
    try {
      const plan = buildAgentPlan(parsed.data.task, process.env)
      const sessionId = sessions.start(plan, project.path)
      return { ok: true, sessionId, projectId: project.id, title: project.name }
    } catch (err) {
      return { ok: false, error: `Failed to start terminal: ${(err as Error).message}` }
    }
  })

  // Root agent: no renderer input at all; the cwd is the plugins folder resolved from the manifest.
  ipcMain.handle(CHANNELS.terminalStartRoot, async (e): Promise<StartRootResult> => {
    if (!trusted(e)) return { ok: false, error: 'untrusted sender' }
    const m = await loadProjects()
    if (!m.ok) return { ok: false, error: m.error }
    const root = resolvePluginsRoot(m.manifest)
    if (!root.ok) return root
    if (!existsSync(root.root)) return { ok: false, error: `Path does not exist: ${root.root}` }
    // Listed before the agent can create anything; start() below stays synchronous with the spawn.
    const existingPaths = await listUntrackedBuildable(m.manifest, nodeFs).catch((error: unknown) => {
      console.error('[root-handover] cannot list the plugins folder, this session will not be handed over:', error)
      return null
    })
    try {
      const claudeId = randomUUID()
      const sessionId = sessions.start(buildRootAgentPlan(claudeId, process.env), root.root)
      const knownIds = new Set(m.manifest.projects.map((p) => p.id))
      rootHandover.start(sessionId, { claudeId, root: root.root, knownIds, existingPaths })
      return { ok: true, sessionId, title: 'Plugins agent' }
    } catch (err) {
      return { ok: false, error: `Failed to start terminal: ${(err as Error).message}` }
    }
  })

  // Build terminal: the command comes only from the manifest's `build` block; the renderer sends {projectId}.
  ipcMain.handle(CHANNELS.terminalStartBuild, async (e, raw): Promise<StartResult> => {
    if (!trusted(e)) return { ok: false, error: 'untrusted sender' }
    const parsed = projectReadPayload.safeParse(raw)
    if (!parsed.success) return { ok: false, error: 'invalid payload' }
    const project = await findProject(parsed.data.projectId)
    if (!project) return { ok: false, error: 'unknown project' }
    if (!project.build) return { ok: false, error: `${project.name} has no build block in plugins.yaml` }
    if (!existsSync(project.path)) return { ok: false, error: `Path does not exist: ${project.path}` }
    if (validations.isRunning(project.id)) return { ok: false, error: `A validation is running for ${project.name}.` }
    const target = await checkBuildTarget(project.path, project.build.file, {
      exists: async (p) => existsSync(p),
      realpath
    })
    if (!target.ok) return target
    try {
      const plan = buildBuildPlan(project.build, process.env)
      const started = await builds.tryStart(project.id, () => sessions.start(plan, project.path))
      if (!started.ok) return { ok: false, error: `A build is already running for ${project.name}.` }
      return { ok: true, sessionId: started.sessionId, projectId: project.id, title: `Build ${project.name}` }
    } catch (err) {
      return { ok: false, error: `Failed to start build: ${(err as Error).message}` }
    }
  })

  // Validate terminal: pluginval runs on the newest built .vst3 that main finds itself; the renderer sends {projectId}.
  ipcMain.handle(CHANNELS.terminalStartValidate, async (e, raw): Promise<StartResult> => {
    if (!trusted(e)) return { ok: false, error: 'untrusted sender' }
    const parsed = projectReadPayload.safeParse(raw)
    if (!parsed.success) return { ok: false, error: 'invalid payload' }
    const project = await findProject(parsed.data.projectId)
    if (!project) return { ok: false, error: 'unknown project' }
    if (!existsSync(project.path)) return { ok: false, error: `Path does not exist: ${project.path}` }
    if (builds.isRunning(project.id)) return { ok: false, error: `A build is running for ${project.name}; wait for it to finish.` }
    // Resolve pluginval before anything is spawned: a missing tool is a clear error here, not a failed tab.
    const pluginval = await locatePluginval(project.validate?.pluginval, nodeLocatorPorts(app.getAppPath(), process.env))
    if (!pluginval.ok) return { ok: false, error: pluginval.error }
    const plugin = await resolveVst3ForValidation(project.path, { fs: nodeFs, isInside })
    if (!plugin.ok) return plugin
    try {
      const plan = buildValidatePlan(plugin.pluginPath, pluginval.path, process.env)
      const started = await validations.tryStart(project.id, () => sessions.start(plan, project.path))
      if (!started.ok) return { ok: false, error: `A validation is already running for ${project.name}.` }
      return { ok: true, sessionId: started.sessionId, projectId: project.id, title: `Validate ${project.name}` }
    } catch (err) {
      return { ok: false, error: `Failed to start validation: ${(err as Error).message}` }
    }
  })

  ipcMain.on(CHANNELS.terminalInput, (e, raw) => {
    const p = inputPayload.safeParse(raw)
    if (trusted(e) && p.success) sessions.write(p.data.sessionId, p.data.data)
  })
  ipcMain.on(CHANNELS.terminalResize, (e, raw) => {
    const p = resizePayload.safeParse(raw)
    if (trusted(e) && p.success) sessions.resize(p.data.sessionId, p.data.cols, p.data.rows)
  })
  ipcMain.on(CHANNELS.terminalKill, (e, raw) => {
    const p = killPayload.safeParse(raw)
    if (!trusted(e) || !p.success) return
    // Free the build slot now so a new click works right after the tab is closed; pty exit is async.
    builds.end(p.data.sessionId)
    validations.end(p.data.sessionId)
    sessions.kill(p.data.sessionId)
    void rootHandover.end(p.data.sessionId)
  })
}

/** The renderer lost (or is losing) its terminal tabs, so nothing could close these sessions: end them. */
const endAllSessions = (): void => {
  teardownSessions(sessions, builds)
  validations.endAll()
  void rootHandover.endAll()
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    backgroundColor: '#0f1115',
    title: 'Alter-Dashboard',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })
  mainWindow.setMenuBarVisibility(false)
  // No remote content: block popups and any navigation away from the app.
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  mainWindow.webContents.on('will-navigate', (ev) => ev.preventDefault())
  documentsStarted = 0
  // A reload or new document wipes the renderer's terminal store; a crash does too.
  mainWindow.webContents.on('did-start-navigation', (details) => {
    if (details.isMainFrame && !details.isSameDocument) {
      if (shouldTeardownOnNavigation({ isMainFrame: true, isSameDocument: false, documentsStarted })) endAllSessions()
      documentsStarted++
    }
  })
  mainWindow.webContents.on('render-process-gone', endAllSessions)

  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (!app.isPackaged && devUrl) void mainWindow.loadURL(devUrl)
  else void mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  mainWindow.on('close', endAllSessions)
  mainWindow.on('closed', () => {
    mainWindow = null
  })
}

if (process.env['ALTER_PTY_SMOKE'] === '1') {
  // Headless proof that node-pty loads and works under Electron's ABI.
  void app.whenReady().then(async () => {
    const r = await runPtySmoke()
    console.log(`[pty-smoke] ${r.ok ? 'OK' : 'FAIL'}: ${r.detail}`)
    app.exit(r.ok ? 0 : 1)
  })
} else {
  app.whenReady().then(() => {
    registerIpc()
    createWindow()
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })
  const holdQuitForHandover = createQuitGate({
    hasWork: () => rootHandover.busy,
    flush: () => rootHandover.endAll(),
    quit: () => app.quit(),
    timeoutMs: HANDOVER_QUIT_TIMEOUT_MS
  })
  app.on('before-quit', (event) => {
    captureAbort.abort()
    endAllSessions()
    holdQuitForHandover(event)
  })
  app.on('window-all-closed', () => {
    endAllSessions()
    app.quit()
  })
}
