# Alter-Dashboard

Personal desktop dashboard to track and work on JUCE/C++ audio plugin projects.
Pick a project, click **Work with agent**, and get an integrated terminal tab running `claude` in that project's repo.

Stack: Electron + electron-vite + React + TypeScript, xterm.js + node-pty (ConPTY), zod, vitest. Windows-first.

## Install / run / test

```bash
pnpm install           # node-pty ships Windows prebuilds; no compiler needed
pnpm dev                # start the app with HMR
pnpm build              # production build into ./out
pnpm typecheck
pnpm test                # vitest (core readers, terminal command builder, build discovery)
pnpm smoke:pty          # headless proof that node-pty loads under Electron's ABI
```

Package manager: pnpm (pinned in `packageManager`). Build scripts are allowed only for `electron` and `node-pty` in `pnpm-workspace.yaml`. If `pnpm dev` fails with `Electron uninstall`, run `node node_modules/electron/install.js` once to download the binary.

Projects live in `plugins.yaml` (absolute paths; `stage`: idea|alpha|beta|released; `buildSystem`: jucer|cmake|both).
Requirements at runtime: `git`, PowerShell and the `claude` CLI on `PATH`.

### Discovering new projects

The global **Refresh** button first scans the plugins folder (`root` in `plugins.yaml`, else the common parent of the project paths) and appends any project that is not listed yet to `plugins.yaml`, then reloads the overview. The per-card refresh never scans.

- Projects scaffolded from the **+** tab are registered the same way: the scan runs when you leave that tab for Overview, close it, or its session exits (no polling). The tab is renamed after the new project only when exactly one project was added, you have not renamed the tab yourself, and no other **+** tab is still running (the scan cannot tell which tab created a project, so with several candidates the tabs keep their titles).
- Only direct child folders are considered (no recursion); hidden folders (`.name`), `node_modules` and symlinks/junctions are skipped, as is any folder whose path is already in `plugins.yaml` (compared case-insensitively on Windows paths).
- A folder counts as a project when it contains a `*.jucer` file (`buildSystem: jucer`), a `CMakeLists.txt` (`cmake`), or both (`both`).
- New entries are minimal: `id` = lowercase slug of the folder name (`-2`, `-3`... on collisions), `name` = folder name, `path` = the folder, `stage: idea`, `formats: [VST3]`, no `build` block (add one by hand to enable the Build button).
- Existing entries are never changed. When `projects` is a block list, the new entries are appended as text and everything else in the file stays byte for byte; when `projects` is empty or written in flow style, comments are kept but spacing may be normalised. The file is re-read right before an atomic write (temp file + rename). If `plugins.yaml` does not validate, nothing is written and the error is shown as a notice. A notice also lists what was added.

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
- `terminal:startBuild` takes only `{projectId}` (strict). The command comes exclusively from the project's `build` block in `plugins.yaml`; see [Build standalone](#build-standalone).
- `terminal:startValidate` takes only `{projectId}` (strict). Main finds the newest built `.vst3` itself and runs a fixed pluginval script; see [Validate plugin](#validate-plugin).
- All pty sessions are killed on app quit.

## Progress readers

Two read-only readers in `src/core` feed the project cards. They take an injected `FsPort` (Node adapter: `src/main/nodeFs.ts`) and never throw.

- `readOpenspec(projectPath)`: reads `openspec/` (active changes with task progress, archived count, specs).
- `readRoadmap(projectPath)`: reads `ROADMAP.md` checklists (overall and per-section done/total).

IPC channels `projects:openspec` and `projects:roadmap` (preload: `getOpenspec(projectId)`, `getRoadmap(projectId)`). The renderer sends only `{ projectId }`; main validates it with zod, checks the sender and resolves the path from the manifest.

## Standalone builds

Each card shows the date of the project's latest standalone build and a **Launch standalone** button. "Latest" is the `.exe` with the newest modification time (ties broken by path) across all configs and layouts. Helper executables are ignored by whole-filename match, not substring: stems starting with `unins`; `setup`, `install`, `installer` or `uninstaller` optionally followed only by arch/version tokens (`Setup_x64`, `install-1.2`); stems starting with `vcredist` or `vc_redist`; and `crashpad_handler`, `crashreporter`, `crashreport(er)`, `crash_report`, `crash-handler`. Plugins such as `CrashSynth.exe` or `SetupSynth.exe` are kept. Non-exe files are ignored too. Supported layouts are searched under any top-level project folder whose name starts with `build` (case-insensitive: `Builds`, `build`, `build64`, `buildRelease`, ...), `cmake-build*` and `out`; `CMakeFiles`, `_deps`, `*.dir`, `node_modules` and `.git` are skipped:

- Projucer / Visual Studio: `Builds/VisualStudio*/x64/<Config>/Standalone Plugin/*.exe`
- Projucer GUI apps (`guiapp` target): `Builds/VisualStudio*/<arch>/<Config>/App/*.exe` (only at exactly that position; other folders named `App` are ignored)
- CMake (`juce_add_plugin`): `<build dir>/**/<Name>_artefacts/<Config>/Standalone/*.exe` (any config, any build-dir name such as `build`, `build-plugin-release`)

The scan is bounded: at most 8 concurrent filesystem calls, at most 9 directory levels, and at most 2000 directories per scan. If the budget runs out, the best build found so far is shown (or none), never an error.

The renderer only sends the project id; the main process re-resolves the build and spawns it detached (no shell, no arguments).

Link policy and launch-time checks:

- Symlinks and Windows junctions are never followed or launched. The scan does not descend into a linked directory (including a linked build root) and ignores `.exe` files that are links, so a link inside a build folder cannot point the launched program outside the project.
- On **Launch standalone**, main re-resolves the build and, immediately before spawning, re-checks through the filesystem port that the exe (a) still exists and is a regular file, (b) is not a link, (c) has the same modification time as when it was found, and (d) has a real path inside the project's real path (same containment check as the build terminal). If any check fails nothing is started and the card shows an error. The exe path never reaches the renderer.
- Limit: this is a check-then-use guard. A file swapped in the instant between the final check and the operating system starting the process cannot be excluded from user-space.
- Roadmap and OpenSpec file reads (`ROADMAP.md`, `tasks.md`, ...) refuse symbolic links and non-regular files and reject files larger than 1 MB; the card then shows an error (roadmap) or no task progress (OpenSpec) instead of failing.

## Automatic screenshots

When you click **Launch standalone**, main captures that app's window and shows it at the top of the card (fixed 16:10 box, `object-fit: contain`, tooltip with the capture date). Each launch overwrites the project's previous screenshot.

- How: `spawnDetached` returns the child's pid. A fixed PowerShell script (run with `execFile`, no shell; the pid is passed in the `ALTER_CAPTURE_PID` environment variable and re-validated) polls `Get-Process -Id <pid>` for up to 20 s until it has a main window and returns its HWND. Main then asks Electron `desktopCapturer` for window sources and keeps only the one whose id is exactly `window:<HWND>:<n>`. After a 1.5 s settle delay it retries a few times if the window is not listed yet or the image is blank (transparent or all black).
- Storage: `<userData>/screenshots/<projectId>.png` (written only by main, atomically; the path is built by a tested helper that rejects anything but manifest ids, Windows device names and traversal). The image is downscaled to at most 640 px wide. Capture time is the file's modification time.
- IPC: `projects:screenshot` `{ projectId }` (strict, sender-checked) returns a `data:` URL; `screenshot:updated` `{ projectId }` tells the card to re-fetch. The renderer never sends a path, title or pid. The existing CSP already allows `img-src data:`.
- Privacy: only the window of the process just spawned is kept; thumbnails of all other windows are discarded immediately and never stored or sent.
- Safety: the launch never waits for or fails because of the capture; at most one capture per project runs at a time (a repeated launch during a capture does not start another); quitting cancels a pending capture.
- Limits: minimized windows cannot be captured; GPU/overlay/layered windows may render differently or blank; capture happens only for launches made from the dashboard; apps that start through a launcher process (the spawned pid exits or never owns the window) are not captured, and the old screenshot is kept. Failures are silent: the previous screenshot stays.

## Build standalone

A project with a `build` block in `plugins.yaml` gets a **Build standalone** button on its card (shown as a primary button when no standalone build exists, as a secondary **Rebuild** when one does). It opens a terminal tab titled `Build <name>` that runs the build so you can watch the output; the shell stays open and ends with `=== BUILD SUCCEEDED ===` or `=== BUILD FAILED ===`.

```yaml
build:
  tool: msbuild | cmake
  file: Builds/VisualStudio2026/App.sln   # msbuild: the .sln; cmake: an already configured build dir (`cmake --build` does not configure)
  config: Release                          # optional, default Release, letters only
  target: MyPlugin_Standalone              # optional, [A-Za-z0-9_.-]+, must not start with "-"
```

- **One build per project at a time.** While a project's build is running its button shows a disabled **Building...** state, and main refuses a second `terminal:startBuild` for that project with `A build is already running for <name>.`. The state clears when the build finishes (success or failure) or when its terminal is closed or exits. The terminal stays open after the build so you can read the output. The finish signal is the final marker line (`=== BUILD SUCCEEDED ===` or `=== BUILD FAILED ===`) in the terminal output: it must be a whole line (ANSI colours and CR/LF ignored), is detected once, and is announced to the renderer as `build:finished` carrying only `{sessionId, ok}`. A project's own build output could print that line itself, which would only unblock the button early. Other projects are unaffected, and quitting the app kills all sessions and resets the guard. The guard lives in the main process and is the single source of truth, so it is always consistent with the sessions that actually exist. **Reloading the window ends running builds and agent terminals**: a reload (or a renderer crash, or closing the window) discards the terminal tabs, so main kills every pty and clears the guard instead of leaving orphaned sessions that no tab could close; a manual reload therefore kills a build in progress. Same-document navigations such as hash changes or HMR updates do not.
- msbuild: finds `MSBuild.exe` through `vswhere` (falls back to `msbuild` on PATH) and runs `msbuild <sln> /m /p:Configuration=<config> /p:Platform=x64 [/t:<target>]`.
- cmake: runs `cmake --build <dir> --config <config> [--target <target>]` (`cmake` on PATH, falling back to `C:\Program Files\CMake\bin`).

Security model:

- Manifest only: the renderer sends just `{projectId}`; it never supplies a path, tool or argument, and the `build` block is not sent to it (only a `canBuild` boolean).
- The PowerShell script is a fixed constant per tool (`-EncodedCommand`). `file`, `config` and `target` reach it only through the environment variables `ALTER_BUILD_FILE`, `ALTER_BUILD_CONFIG` and `ALTER_BUILD_TARGET`, and are never concatenated into script text.
- `file` must be relative: absolute paths, drive letters, UNC paths, `..` segments and empty values are rejected at manifest load. Before launching, main checks that the file exists and still lies inside the project root after resolving symlinks/junctions. The working directory is the project root.

Limitation: the "Latest build" date is read when the card loads, so it does not update by itself when the build finishes. Click the card's refresh button afterwards to re-read it.

## Validate plugin

Each card has a **Validate plugin** button that runs [pluginval](https://github.com/Tracktion/pluginval) on the project's newest built `.vst3`. It opens a terminal tab titled `Validate <name>` (kept open afterwards) that ends with `=== VALIDATION PASSED ===` or `=== VALIDATION FAILED ===`, and the card shows a **pass** / **fail** badge for the newest finished run of this session (the badge is lost when the tab is closed or the window reloads). The button is disabled when no built `.vst3` exists, while a validation runs, and while a build of the same project runs.

```yaml
validate:                                  # optional block
  pluginval: C:\tools\pluginval.exe        # optional absolute path; default: `pluginval` on PATH
```

- **Finding pluginval.** Main resolves the executable before opening any tab; the first hit wins and every candidate must be an existing regular file (links/junctions are rejected):
  1. `validate.pluginval` in `plugins.yaml`. If it is set but the file is missing, validation fails with an error naming that path (it does not fall through).
  2. `PLUGINVAL_PATH` from the process environment, then from a `.env` file next to `plugins.yaml`. It must be an absolute path; if set but unusable, the error names the source and the path.
  3. A `pluginval` executable on `PATH` (Windows: `.exe`, `.cmd`, `.bat`, in `PATHEXT` order).
  4. Standard Windows folders: `%ProgramFiles%\pluginval\pluginval.exe`, `%ProgramFiles(x86)%\pluginval\pluginval.exe`, `%LOCALAPPDATA%\Programs\pluginval\pluginval.exe`.

  If nothing is found, the card shows an error listing what was checked and how to fix it (set `validate.pluginval`, set `PLUGINVAL_PATH` in a `.env`, or add pluginval to `PATH`; releases: https://github.com/Tracktion/pluginval/releases), and no terminal tab is started. `.env` is git-ignored; create it yourself, for example:

  ```
  # .env (next to plugins.yaml)
  PLUGINVAL_PATH=C:\tools\pluginval\pluginval.exe
  ```

  The `.env` format is minimal: `KEY=VALUE` lines, `#` comments, optional surrounding quotes, no escapes and no variable expansion; only `PLUGINVAL_PATH` is read.
- The `.vst3` is found with the same scan as the standalone (build folders, depth/directory budget, links never followed): `<build dir>/**/<Name>_artefacts/<Config>/VST3/*.vst3` (CMake) and `Builds/VisualStudio*/<arch>/<Config>/VST3/*.vst3` (Projucer). Both single-file plugins and bundle directories are supported; the bundle folder is passed to pluginval as is. Limitation: for a bundle, "newest" uses the bundle folder's own modification time, which may not change when only the binary inside is rebuilt.
- Command: `pluginval --strictness-level 5 --validate <plugin>` (flags from pluginval's documented CLI), as a fixed PowerShell script; the plugin path and the pluginval path reach it only through `ALTER_VALIDATE_TARGET` / `ALTER_PLUGINVAL`. Exit code 0 prints the PASSED marker, anything else (or a pluginval that vanished after resolution) the FAILED marker; the marker is detected like the build one and announced as `build:finished` `{sessionId, ok}`.
- One validation per project at a time; a validation and a build of the same project never run together. Before spawning, main re-checks the plugin is still the discovered one (exists, not a link, same mtime, real path inside the project). The renderer sends just `{projectId}` and never receives the `validate` block.
