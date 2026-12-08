import { joinPath, type FsPort } from './fs'

export type StandaloneResult =
  | { ok: true; present: false }
  | { ok: true; present: true; exePath: string; builtAt: string; config: string }
  | { ok: false; error: string }

/** Lexical containment check (main passes the same `isInside` that guards terminal:startBuild). */
export type InsidePort = (root: string, target: string) => boolean

/** Spawns a detached process; resolves once it started (with its pid) or failed to start. Must not throw. */
export type SpawnPort = (exePath: string, cwd: string) => Promise<{ ok: true; pid?: number } | { ok: false; error: string }>

/**
 * Deepest supported layout is Projucer/VS: <root>/VisualStudio20xx/x64/<Config>/Standalone Plugin
 * (listing <Config> is depth 4; Projucer GUI apps use .../<Config>/App at the same position) and nested CMake: <root>/<sub...>/<Name>_artefacts/<Config>/Standalone
 * (e.g. build/Source/plugin/X_artefacts/Release, depth 5). 9 leaves generous slack for monorepo-style nesting.
 */
export const MAX_DEPTH = 9
/** Total directories listed per scan (excluding the project root and the standalone folders themselves). */
export const DEFAULT_MAX_DIRS = 2000
/** Max concurrent listDir/stat calls per scan. */
export const DEFAULT_CONCURRENCY = 8
/**
 * Top-level project folders that may contain build output: any name starting with "build"
 * (Builds, build, build64, buildRelease, build-x, ...), plus cmake-build* (CLion) and out.
 */
export const BUILD_ROOT = /^(build.*|cmake-build.*|out)$/i
export const SKIP_DIR = /^(CMakeFiles|_deps|node_modules|\.git)$|\.dir$/i

/**
 * Helper executables (installers, redistributables, crash handlers) are matched on the whole filename
 * stem, never as a substring, so real plugins like CrashSynth, SetupSynth or InstallerLab are kept.
 * Ignored stems (case-insensitive, ".exe" removed):
 *  - starts with "unins"                       (unins000, uninstall)
 *  - setup / install / installer / uninstaller, optionally followed only by arch/version tokens
 *    (setup, Setup_x64, install-1.2, Installer)
 *  - starts with "vcredist" or "vc_redist"     (vc_redist.x64, vcredist_x86)
 *  - crashpad_handler, crashreporter, crashreport(er), crash_report, crash-handler
 */
// Linear-time by construction: at most 4 tokens; a version token needs a mandatory separator and
// digit runs have a single partitioning (\d+ then \.\d+ groups), so nothing can backtrack exponentially.
const ARCH_SUFFIX = String.raw`(?:[-_. ]?(?:x64|x86|win32|win64)|[-_. ]v?\d+(?:\.\d+)*){0,4}`
const HELPER_STEM = [
  /^unins/,
  new RegExp(`^(?:setup|install(?:er)?|uninstaller)${ARCH_SUFFIX}$`),
  /^vc_?redist/,
  /^crash(?:pad)?[-_ ]?(?:handler|report(?:er)?)$/
]

export interface Candidate {
  /** Absolute path of the found artefact (an .exe, or a .vst3 file/bundle). */
  exePath: string
  mtimeMs: number
  config: string
}

export interface ScanOptions {
  /** Max concurrent fs calls (default 8). */
  concurrency?: number
  /** Max directories listed before the scan stops descending (default 2000). */
  maxDirs?: number
}

export const isHelperStem = (stem: string): boolean => HELPER_STEM.some((re) => re.test(stem.toLowerCase()))

const isExe = (name: string): boolean => /\.exe$/i.test(name) && !isHelperStem(name.slice(0, -4))

/** Runs async tasks with at most `max` in flight; task start order is FIFO. */
export function createLimiter(max: number): <T>(task: () => Promise<T>) => Promise<T> {
  let active = 0
  const waiting: Array<() => void> = []
  const next = (): void => {
    if (active < max && waiting.length > 0) waiting.shift()!()
  }
  return async <T>(task: () => Promise<T>): Promise<T> => {
    if (active >= max) await new Promise<void>((resolve) => waiting.push(resolve))
    active++
    try {
      return await task()
    } finally {
      active--
      next()
    }
  }
}

export type Limit = ReturnType<typeof createLimiter>

export async function safeList(fs: FsPort, limit: Limit, dir: string) {
  try {
    return await limit(() => fs.listDir(dir))
  } catch {
    return []
  }
}

async function collectExes(fs: FsPort, limit: Limit, dir: string, config: string, out: Candidate[]): Promise<void> {
  const entries = await safeList(fs, limit, dir)
  await Promise.all(
    entries
      .filter((entry) => !entry.isDirectory && !entry.isSymbolicLink && isExe(entry.name))
      .map(async (entry) => {
        const exePath = joinPath(dir, entry.name)
        try {
          // lstat, not stat: a link (or junction) must never become a launch candidate.
          const st = await limit(() => fs.lstat(exePath))
          if (st && st.isFile && !st.isSymbolicLink) out.push({ exePath, mtimeMs: st.mtimeMs, config })
        } catch {
          /* unreadable file: ignore */
        }
      })
  )
}

export interface Level {
  dir: string
  trail: string[]
}

export const byName = (a: { name: string }, b: { name: string }): number => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)

/**
 * Breadth-first walk of the build roots looking for standalone output folders:
 *  - jucer/VS:  .../<Config>/Standalone Plugin/
 *  - jucer/VS GUI app: <buildRoot>/VisualStudio20xx/<arch>/<Config>/App/
 *  - cmake:     .../<name>_artefacts/<Config>/Standalone/
 * Levels and siblings are processed in sorted order, so which directories fit in the budget never
 * depends on I/O completion order.
 */
export interface WalkContext {
  /** Folder directly below a `<Name>_artefacts` directory. */
  underArtefacts: boolean
  /** Projucer config folder (depth 4 below the build root, under a VisualStudio* folder). */
  underProjucerConfig: boolean
}

/** Which child directories are output folders to scan for artefacts (instead of being descended into). */
export interface LeafKind {
  isLeaf(name: string, ctx: WalkContext): boolean
  collect(fs: FsPort, limit: Limit, dir: string, config: string, out: Candidate[]): Promise<void>
}

const STANDALONE_KIND: LeafKind = {
  isLeaf: (name, ctx) => name === 'Standalone Plugin' || (name === 'Standalone' && ctx.underArtefacts) || (name === 'App' && ctx.underProjucerConfig),
  collect: collectExes
}

export async function walk(fs: FsPort, limit: Limit, roots: Level[], maxDirs: number, out: Candidate[], kind: LeafKind = STANDALONE_KIND): Promise<void> {
  let budget = maxDirs
  let level = roots
  for (let depth = 1; depth <= MAX_DEPTH && level.length > 0 && budget > 0; depth++) {
    const batch = level.slice(0, budget)
    budget -= batch.length
    const listings = await Promise.all(batch.map((l) => safeList(fs, limit, l.dir)))
    const next: Level[] = []
    const exeScans: Promise<void>[] = []
    batch.forEach((l, i) => {
      const config = l.trail[l.trail.length - 1]!
      const underArtefacts = l.trail.length >= 2 && l.trail[l.trail.length - 2]!.endsWith('_artefacts')
      // Projucer GUI app: exactly <buildRoot>/VisualStudio*/<arch>/<Config>/App (the config folder is depth 4).
      const underProjucerConfig = l.trail.length === 4 && /^VisualStudio/i.test(l.trail[1]!)
      for (const e of listings[i]!.filter((x) => x.isDirectory && !x.isSymbolicLink && !SKIP_DIR.test(x.name)).sort(byName)) {
        const child = joinPath(l.dir, e.name)
        if (kind.isLeaf(e.name, { underArtefacts, underProjucerConfig })) {
          exeScans.push(kind.collect(fs, limit, child, config, out))
        } else {
          next.push({ dir: child, trail: [...l.trail, e.name] })
        }
      }
    })
    await Promise.all(exeScans)
    level = next
  }
}

export async function scanBest(projectPath: string, fs: FsPort, opts: ScanOptions, kind: LeafKind = STANDALONE_KIND): Promise<Candidate | null> {
  const limit = createLimiter(Math.max(1, opts.concurrency ?? DEFAULT_CONCURRENCY))
  const found: Candidate[] = []
  const roots = (await safeList(fs, limit, projectPath))
    .filter((e) => e.isDirectory && !e.isSymbolicLink && BUILD_ROOT.test(e.name))
    .sort(byName)
    .map((r) => ({ dir: joinPath(projectPath, r.name), trail: [r.name] }))
  await walk(fs, limit, roots, opts.maxDirs ?? DEFAULT_MAX_DIRS, found, kind)
  if (found.length === 0) return null
  found.sort((a, b) => b.mtimeMs - a.mtimeMs || (a.exePath < b.exePath ? -1 : a.exePath > b.exePath ? 1 : 0))
  return found[0]!
}

/**
 * Newest standalone .exe across all configs and build layouts. Never throws.
 * Symlinks and junctions are never followed or launched: link directories are not descended into and
 * link files are not candidates. Cost is bounded (concurrency limit + directory budget); when the budget
 * runs out the best candidate found so far is returned. Ties on mtime are broken by path for determinism.
 */
export async function findLatestStandalone(projectPath: string, fs: FsPort, opts: ScanOptions = {}): Promise<StandaloneResult> {
  try {
    const best = await scanBest(projectPath, fs, opts)
    if (!best) return { ok: true, present: false }
    return { ok: true, present: true, exePath: best.exePath, builtAt: new Date(best.mtimeMs).toISOString(), config: best.config }
  } catch (err) {
    return { ok: false, error: `Failed to scan builds: ${(err as Error).message}` }
  }
}

function dirnameOf(path: string): string {
  const i = Math.max(path.lastIndexOf('\\'), path.lastIndexOf('/'))
  return i > 0 ? path.slice(0, i) : path
}

type Verdict = { ok: true } | { ok: false; error: string }

/**
 * Last checks before spawn, all through ports: the exe must still be the file that was discovered
 * (exists, regular file, not a link, same mtime) and its realpath must lie inside the project's realpath.
 * The mtime comparison guards against a swap between discovery and launch; it cannot close the OS-level
 * window between this check and the actual CreateProcess call.
 */
async function verifyBeforeLaunch(projectPath: string, best: Candidate, deps: { fs: FsPort; isInside: InsidePort }): Promise<Verdict> {
  try {
    const st = await deps.fs.lstat(best.exePath)
    if (!st) return { ok: false, error: 'Refusing to launch: the standalone build no longer exists' }
    if (st.isSymbolicLink) return { ok: false, error: 'Refusing to launch: the standalone build is a symbolic link or junction' }
    if (!st.isFile) return { ok: false, error: 'Refusing to launch: the standalone build is not a regular file' }
    if (st.mtimeMs !== best.mtimeMs) return { ok: false, error: 'Refusing to launch: the standalone build changed since it was found' }
    const [realRoot, realExe] = await Promise.all([deps.fs.realpath(projectPath), deps.fs.realpath(best.exePath)])
    if (!deps.isInside(realRoot, realExe)) return { ok: false, error: 'Refusing to launch: the standalone build resolves outside the project' }
    return { ok: true }
  } catch (err) {
    return { ok: false, error: `Refusing to launch: cannot verify the standalone build (${(err as Error).message})` }
  }
}

/**
 * Re-resolves the latest build itself (never trusts a caller-supplied path), verifies it again and
 * launches it. Never throws.
 */
export async function launchLatestStandalone(
  projectPath: string,
  deps: { fs: FsPort; spawn: SpawnPort; isInside: InsidePort }
): Promise<{ ok: true; pid?: number } | { ok: false; error: string }> {
  let best: Candidate | null
  try {
    best = await scanBest(projectPath, deps.fs, {})
  } catch (err) {
    return { ok: false, error: `Failed to scan builds: ${(err as Error).message}` }
  }
  if (!best) return { ok: false, error: 'No standalone build found' }
  const verdict = await verifyBeforeLaunch(projectPath, best, deps)
  if (!verdict.ok) return verdict
  try {
    return await deps.spawn(best.exePath, dirnameOf(best.exePath))
  } catch (err) {
    return { ok: false, error: (err as Error).message }
  }
}
