import { joinPath, type FsPort } from './fs'

export type StandaloneResult =
  | { ok: true; present: false }
  | { ok: true; present: true; exePath: string; builtAt: string; config: string }
  | { ok: false; error: string }

/** Spawns a detached process; resolves once it started or failed to start. Must not throw. */
export type SpawnPort = (exePath: string, cwd: string) => Promise<{ ok: true } | { ok: false; error: string }>

/**
 * Deepest supported layout is Projucer/VS: <root>/VisualStudio20xx/x64/<Config>/Standalone Plugin
 * (listing <Config> is depth 4) and nested CMake: <root>/<sub...>/<Name>_artefacts/<Config>/Standalone
 * (e.g. build/Source/plugin/X_artefacts/Release, depth 5). 9 leaves generous slack for monorepo-style nesting.
 */
const MAX_DEPTH = 9
/** Total directories listed per scan (excluding the project root and the standalone folders themselves). */
const DEFAULT_MAX_DIRS = 2000
/** Max concurrent listDir/stat calls per scan. */
const DEFAULT_CONCURRENCY = 8
/**
 * Top-level project folders that may contain build output: any name starting with "build"
 * (Builds, build, build64, buildRelease, build-x, ...), plus cmake-build* (CLion) and out.
 */
const BUILD_ROOT = /^(build.*|cmake-build.*|out)$/i
const SKIP_DIR = /^(CMakeFiles|_deps|node_modules|\.git)$|\.dir$/i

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

interface Candidate {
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

type Limit = ReturnType<typeof createLimiter>

async function safeList(fs: FsPort, limit: Limit, dir: string) {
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
      .filter((entry) => !entry.isDirectory && isExe(entry.name))
      .map(async (entry) => {
        const exePath = joinPath(dir, entry.name)
        try {
          const st = await limit(() => fs.stat(exePath))
          if (st && !st.isDirectory) out.push({ exePath, mtimeMs: st.mtimeMs, config })
        } catch {
          /* unreadable file: ignore */
        }
      })
  )
}

interface Level {
  dir: string
  trail: string[]
}

const byName = (a: { name: string }, b: { name: string }): number => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)

/**
 * Breadth-first walk of the build roots looking for standalone output folders:
 *  - jucer/VS:  .../<Config>/Standalone Plugin/
 *  - cmake:     .../<name>_artefacts/<Config>/Standalone/
 * Levels and siblings are processed in sorted order, so which directories fit in the budget never
 * depends on I/O completion order.
 */
async function walk(fs: FsPort, limit: Limit, roots: Level[], maxDirs: number, out: Candidate[]): Promise<void> {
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
      for (const e of listings[i]!.filter((x) => x.isDirectory && !SKIP_DIR.test(x.name)).sort(byName)) {
        const child = joinPath(l.dir, e.name)
        if (e.name === 'Standalone Plugin' || (e.name === 'Standalone' && underArtefacts)) {
          exeScans.push(collectExes(fs, limit, child, config, out))
        } else {
          next.push({ dir: child, trail: [...l.trail, e.name] })
        }
      }
    })
    await Promise.all(exeScans)
    level = next
  }
}

/**
 * Newest standalone .exe across all configs and build layouts. Never throws.
 * Cost is bounded (concurrency limit + directory budget); when the budget runs out the best
 * candidate found so far is returned. Ties on mtime are broken by path for determinism.
 */
export async function findLatestStandalone(projectPath: string, fs: FsPort, opts: ScanOptions = {}): Promise<StandaloneResult> {
  try {
    const limit = createLimiter(Math.max(1, opts.concurrency ?? DEFAULT_CONCURRENCY))
    const found: Candidate[] = []
    const roots = (await safeList(fs, limit, projectPath))
      .filter((e) => e.isDirectory && BUILD_ROOT.test(e.name))
      .sort(byName)
      .map((r) => ({ dir: joinPath(projectPath, r.name), trail: [r.name] }))
    await walk(fs, limit, roots, opts.maxDirs ?? DEFAULT_MAX_DIRS, found)
    if (found.length === 0) return { ok: true, present: false }
    found.sort((a, b) => b.mtimeMs - a.mtimeMs || (a.exePath < b.exePath ? -1 : a.exePath > b.exePath ? 1 : 0))
    const best = found[0]!
    return { ok: true, present: true, exePath: best.exePath, builtAt: new Date(best.mtimeMs).toISOString(), config: best.config }
  } catch (err) {
    return { ok: false, error: `Failed to scan builds: ${(err as Error).message}` }
  }
}

function dirnameOf(path: string): string {
  const i = Math.max(path.lastIndexOf('\\'), path.lastIndexOf('/'))
  return i > 0 ? path.slice(0, i) : path
}

/** Re-resolves the latest build itself (never trusts a caller-supplied path) and launches it. */
export async function launchLatestStandalone(
  projectPath: string,
  deps: { fs: FsPort; spawn: SpawnPort }
): Promise<{ ok: true } | { ok: false; error: string }> {
  const found = await findLatestStandalone(projectPath, deps.fs)
  if (!found.ok) return found
  if (!found.present) return { ok: false, error: 'No standalone build found' }
  try {
    return await deps.spawn(found.exePath, dirnameOf(found.exePath))
  } catch (err) {
    return { ok: false, error: (err as Error).message }
  }
}
