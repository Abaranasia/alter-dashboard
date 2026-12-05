import { joinPath, type FsPort } from './fs'

export type StandaloneResult =
  | { ok: true; present: false }
  | { ok: true; present: true; exePath: string; builtAt: string; config: string }
  | { ok: false; error: string }

/** Spawns a detached process; resolves once it started or failed to start. Must not throw. */
export type SpawnPort = (exePath: string, cwd: string) => Promise<{ ok: true } | { ok: false; error: string }>

const MAX_DEPTH = 9
/** Top-level project folders that may contain build output (jucer: Builds, cmake: build*, out). */
const BUILD_ROOT = /^(builds?|build[-_.].*|cmake-build.*|out)$/i
const SKIP_DIR = /^(CMakeFiles|_deps|node_modules|\.git)$|\.dir$/i
const HELPER_EXE = /unins|setup|install|crash|redist/i

interface Candidate {
  exePath: string
  mtimeMs: number
  config: string
}

const isExe = (name: string): boolean => /\.exe$/i.test(name) && !HELPER_EXE.test(name)

async function safeList(fs: FsPort, dir: string) {
  try {
    return await fs.listDir(dir)
  } catch {
    return []
  }
}

async function collectExes(fs: FsPort, dir: string, config: string, out: Candidate[]): Promise<void> {
  for (const entry of await safeList(fs, dir)) {
    if (entry.isDirectory || !isExe(entry.name)) continue
    const exePath = joinPath(dir, entry.name)
    try {
      const st = await fs.stat(exePath)
      if (st && !st.isDirectory) out.push({ exePath, mtimeMs: st.mtimeMs, config })
    } catch {
      /* unreadable file: ignore */
    }
  }
}

/**
 * Walks a build root looking for standalone output folders:
 *  - jucer/VS:  .../<Config>/Standalone Plugin/
 *  - cmake:     .../<name>_artefacts/<Config>/Standalone/
 */
async function walk(fs: FsPort, dir: string, trail: string[], depth: number, out: Candidate[]): Promise<void> {
  if (depth > MAX_DEPTH) return
  const subdirs = (await safeList(fs, dir)).filter((e) => e.isDirectory && !SKIP_DIR.test(e.name))
  await Promise.all(
    subdirs.map(async (e) => {
      const child = joinPath(dir, e.name)
      const config = trail[trail.length - 1]
      const underArtefacts = trail.length >= 2 && trail[trail.length - 2]!.endsWith('_artefacts')
      if (config !== undefined && (e.name === 'Standalone Plugin' || (e.name === 'Standalone' && underArtefacts))) {
        await collectExes(fs, child, config, out)
      } else {
        await walk(fs, child, [...trail, e.name], depth + 1, out)
      }
    })
  )
}

/** Newest standalone .exe across all configs and build layouts. Never throws. */
export async function findLatestStandalone(projectPath: string, fs: FsPort): Promise<StandaloneResult> {
  try {
    const found: Candidate[] = []
    const roots = (await safeList(fs, projectPath)).filter((e) => e.isDirectory && BUILD_ROOT.test(e.name))
    await Promise.all(roots.map((r) => walk(fs, joinPath(projectPath, r.name), [r.name], 1, found)))
    if (found.length === 0) return { ok: true, present: false }
    found.sort((a, b) => b.mtimeMs - a.mtimeMs || a.exePath.localeCompare(b.exePath))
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
