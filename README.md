# Alter-Dashboard

Personal desktop dashboard to track and work on JUCE/C++ audio plugin projects.
Pick a project, click **Work with agent**, and get an integrated terminal tab running `claude` in that project's repo.

Stack: Electron + electron-vite + React + TypeScript, xterm.js + node-pty (ConPTY), zod, vitest. Windows-first.

## Install / run / test

```bash
npm install            # node-pty ships Windows prebuilds; no compiler needed
npm run dev            # start the app with HMR
npm run build          # production build into ./out
npm run typecheck
npm test               # vitest (core readers, terminal command builder, build discovery)
npm run smoke:pty      # headless proof that node-pty loads under Electron's ABI
```

Projects live in `plugins.yaml` (absolute paths; `stage`: idea|alpha|beta|released; `buildSystem`: jucer|cmake|both).
Requirements at runtime: `git`, PowerShell and the `claude` CLI on `PATH`.

## Architecture (hexagonal)

```
src/core/        pure TS, NO electron/node-pty imports. Manifest loader, git status reader, openspec + ROADMAP.md readers (via an injected `FsPort`). Fully unit tested.
src/main/        Electron main: IPC handlers + adapters (pty sessions). Thin.
src/preload/     contextBridge exposing a minimal typed API. contextIsolation on, nodeIntegration off.
src/renderer/    React UI: overview grid of project cards, project detail/terminal tabs.
src/shared/      IPC channel names, payload schemas (zod, main only) and shared types.
plugins.yaml     manifest at repo root
```

Core reaches git through an injected `GitRunner` port; the real adapter uses `child_process.execFile` (no shell string).

## Security notes

- The renderer never supplies a cwd or command. `terminal:start` takes `{projectId, task?}`; main resolves the path from the manifest.
- The shell command is a fixed PowerShell script (`-EncodedCommand`); the optional task reaches `claude` through an environment variable, never concatenated into a command line.
- IPC payloads are validated with zod in main, senders are checked, the window is sandboxed, navigation/popups are blocked, and a strict CSP is set.
- All pty sessions are killed on app quit.

## Progress readers

Two read-only readers in `src/core` feed the project cards. They take an injected `FsPort` (Node adapter: `src/main/nodeFs.ts`) and never throw.

- `readOpenspec(projectPath)`: reads `openspec/` (active changes with task progress, archived count, specs).
- `readRoadmap(projectPath)`: reads `ROADMAP.md` checklists (overall and per-section done/total).

IPC channels `projects:openspec` and `projects:roadmap` (preload: `getOpenspec(projectId)`, `getRoadmap(projectId)`). The renderer sends only `{ projectId }`; main validates it with zod, checks the sender and resolves the path from the manifest.

## Standalone builds

Each card shows the date of the project's latest standalone build and a **Launch standalone** button. "Latest" is the `.exe` with the newest modification time (ties broken by path) across all configs and layouts. Helper executables are ignored by whole-filename match, not substring: stems starting with `unins`; `setup`, `install`, `installer` or `uninstaller` optionally followed only by arch/version tokens (`Setup_x64`, `install-1.2`); stems starting with `vcredist` or `vc_redist`; and `crashpad_handler`, `crashreporter`, `crashreport(er)`, `crash_report`, `crash-handler`. Plugins such as `CrashSynth.exe` or `SetupSynth.exe` are kept. Non-exe files are ignored too. Supported layouts are searched under any top-level project folder whose name starts with `build` (case-insensitive: `Builds`, `build`, `build64`, `buildRelease`, ...), `cmake-build*` and `out`; `CMakeFiles`, `_deps`, `*.dir`, `node_modules` and `.git` are skipped:

- Projucer / Visual Studio: `Builds/VisualStudio*/x64/<Config>/Standalone Plugin/*.exe`
- CMake (`juce_add_plugin`): `<build dir>/**/<Name>_artefacts/<Config>/Standalone/*.exe` (any config, any build-dir name such as `build`, `build-plugin-release`)

The scan is bounded: at most 8 concurrent filesystem calls, at most 9 directory levels, and at most 2000 directories per scan. If the budget runs out, the best build found so far is shown (or none), never an error.

The renderer only sends the project id; the main process re-resolves the build and spawns it detached (no shell, no arguments).
