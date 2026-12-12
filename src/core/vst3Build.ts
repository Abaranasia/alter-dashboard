import { joinPath, type FsPort } from './fs'
import {
  safeList,
  scanBest,
  type Candidate,
  type InsidePort,
  type LeafKind,
  type Limit,
  type ScanOptions
} from './standaloneBuild'

export type Vst3Result =
  | { ok: true; present: false }
  | { ok: true; present: true; pluginPath: string; builtAt: string; config: string }
  | { ok: false; error: string }

const isVst3Name = (name: string): boolean => /\.vst3$/i.test(name)

/**
 * Collects `.vst3` entries of one `VST3` output folder. A plugin is either a single file (Projucer/VS)
 * or a bundle directory (JUCE CMake on Windows/macOS); the bundle itself is the candidate and is never
 * descended into. Links (symlinks/junctions) are never candidates. For a bundle the modification time is
 * that of the bundle folder itself, which can lag behind a rebuild of the binary inside it.
 */
async function collectVst3(fs: FsPort, limit: Limit, dir: string, config: string, out: Candidate[]): Promise<void> {
  const entries = await safeList(fs, limit, dir)
  await Promise.all(
    entries
      .filter((entry) => !entry.isSymbolicLink && isVst3Name(entry.name))
      .map(async (entry) => {
        const path = joinPath(dir, entry.name)
        try {
          // lstat, not stat: a link must never become a candidate.
          const st = await limit(() => fs.lstat(path))
          if (st && !st.isSymbolicLink && (st.isFile || st.isDirectory)) out.push({ exePath: path, mtimeMs: st.mtimeMs, config })
        } catch {
          /* unreadable entry: ignore */
        }
      })
  )
}

const VST3_KIND: LeafKind = {
  // <Name>_artefacts/<Config>/VST3 (CMake) or <buildRoot>/VisualStudio*/<arch>/<Config>/VST3 (Projucer).
  isLeaf: (name, ctx) => /^VST3$/i.test(name) && (ctx.underArtefacts || ctx.underProjucerConfig),
  collect: collectVst3
}

/** Newest built .vst3 (file or bundle) across all configs and build layouts. Never throws. */
export async function findLatestVst3(projectPath: string, fs: FsPort, opts: ScanOptions = {}): Promise<Vst3Result> {
  try {
    const best = await scanBest(projectPath, fs, opts, VST3_KIND)
    if (!best) return { ok: true, present: false }
    return { ok: true, present: true, pluginPath: best.exePath, builtAt: new Date(best.mtimeMs).toISOString(), config: best.config }
  } catch (err) {
    return { ok: false, error: `Failed to scan builds: ${(err as Error).message}` }
  }
}

type Verdict = { ok: true } | { ok: false; error: string }

/** The plugin must still be what was discovered (exists, not a link, same mtime) and lie inside the project's real path. */
async function verifyPlugin(projectPath: string, best: Candidate, deps: { fs: FsPort; isInside: InsidePort }): Promise<Verdict> {
  try {
    const st = await deps.fs.lstat(best.exePath)
    if (!st) return { ok: false, error: 'Refusing to validate: the plugin no longer exists' }
    if (st.isSymbolicLink) return { ok: false, error: 'Refusing to validate: the plugin is a symbolic link or junction' }
    if (!st.isFile && !st.isDirectory) return { ok: false, error: 'Refusing to validate: the plugin is not a file or bundle folder' }
    if (st.mtimeMs !== best.mtimeMs) return { ok: false, error: 'Refusing to validate: the plugin changed since it was found' }
    const [realRoot, realPlugin] = await Promise.all([deps.fs.realpath(projectPath), deps.fs.realpath(best.exePath)])
    if (!deps.isInside(realRoot, realPlugin)) return { ok: false, error: 'Refusing to validate: the plugin resolves outside the project' }
    return { ok: true }
  } catch (err) {
    return { ok: false, error: `Refusing to validate: cannot verify the plugin (${(err as Error).message})` }
  }
}

/**
 * Re-resolves the newest .vst3 itself (never trusts a caller-supplied path) and verifies it right before
 * the validation command is built. Never throws.
 */
export async function resolveVst3ForValidation(
  projectPath: string,
  deps: { fs: FsPort; isInside: InsidePort }
): Promise<{ ok: true; pluginPath: string } | { ok: false; error: string }> {
  let best: Candidate | null
  try {
    best = await scanBest(projectPath, deps.fs, {}, VST3_KIND)
  } catch (err) {
    return { ok: false, error: `Failed to scan builds: ${(err as Error).message}` }
  }
  if (!best) return { ok: false, error: 'No built .vst3 found in the project' }
  const verdict = await verifyPlugin(projectPath, best, deps)
  return verdict.ok ? { ok: true, pluginPath: best.exePath } : verdict
}
