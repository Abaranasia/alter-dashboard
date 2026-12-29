import { Document, isMap, isSeq, parseDocument, type YAMLSeq } from 'yaml'
import { joinPath, type FsPort } from './fs'
import { parseManifest, type Manifest } from './manifest'
import { resolvePluginsRoot } from './pluginsRoot'

export interface AddedProject {
  id: string
  name: string
}

/** `text` is the manifest to persist (identical to the input when nothing was added). */
export type DiscoverResult = { ok: true; text: string; added: AddedProject[] } | { ok: false; error: string }
export type PersistResult = { ok: true; added: AddedProject[] } | { ok: false; error: string }

/** Where the manifest text lives; the adapter writes atomically. */
export interface ManifestIo {
  read: () => Promise<string>
  write: (text: string) => Promise<void>
}

const ID_PATTERN = /^[a-z0-9][a-z0-9-]*$/
const DEFAULT_FORMATS = ['VST3']
/** Re-runs after a manual edit lands between our read and our write. */
const MAX_ATTEMPTS = 3

const isWin32Style = (p: string): boolean => /^[A-Za-z]:|\\/.test(p)

/** Comparison key: win32-style paths ignore case, separator style and trailing separators. */
export function pathKey(p: string): string {
  const trimmed = p.replace(/[\\/]+$/, '')
  return isWin32Style(p) ? trimmed.replace(/\//g, '\\').toLowerCase() : trimmed
}

export function slugify(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
}

function uniqueId(base: string, taken: Set<string>): string {
  if (!taken.has(base)) return base
  for (let n = 2; ; n++) if (!taken.has(`${base}-${n}`)) return `${base}-${n}`
}

type BuildSystem = 'jucer' | 'cmake' | 'both'

/** null when the folder does not look like a JUCE/C++ project; rejects when it cannot be read. */
async function inferBuildSystem(fs: FsPort, dir: string): Promise<BuildSystem | null> {
  const entries = await fs.listDir(dir)
  const files = entries.filter((e) => !e.isDirectory && !e.isSymbolicLink).map((e) => e.name.toLowerCase())
  const jucer = files.some((n) => n.endsWith('.jucer'))
  const cmake = files.includes('cmakelists.txt')
  return jucer && cmake ? 'both' : jucer ? 'jucer' : cmake ? 'cmake' : null
}

interface NewEntry extends AddedProject {
  path: string
  buildSystem: BuildSystem
}

/** Folders under the plugins root that the manifest does not list. Rejects when the root cannot be listed. */
async function untrackedDirs(manifest: Manifest, fs: FsPort): Promise<{ name: string; path: string }[]> {
  const root = resolvePluginsRoot(manifest)
  if (!root.ok) throw new Error(root.error)
  const known = new Set(manifest.projects.map((p) => pathKey(p.path)))
  return (await fs.listDir(root.root))
    .filter((c) => c.isDirectory && !c.isSymbolicLink && !c.name.startsWith('.') && c.name !== 'node_modules')
    .map((c) => ({ name: c.name, path: joinPath(root.root, c.name) }))
    .filter((c) => !known.has(pathKey(c.path)))
}

/**
 * Paths of the untracked folders that already look buildable; read-only. A folder that cannot be read is
 * included, so a caller excluding these never mistakes it for a newly created one.
 */
export async function listUntrackedBuildable(manifest: Manifest, fs: FsPort): Promise<string[]> {
  const paths: string[] = []
  for (const { path } of await untrackedDirs(manifest, fs)) {
    if (await inferBuildSystem(fs, path).catch(() => 'unreadable')) paths.push(path)
  }
  return paths
}

async function findNew(manifest: Manifest, fs: FsPort): Promise<NewEntry[]> {
  const children = await untrackedDirs(manifest, fs).catch(() => [])
  const taken = new Set(manifest.projects.map((p) => p.id))
  const found: NewEntry[] = []
  for (const child of children) {
    const { path } = child
    const base = slugify(child.name)
    if (!ID_PATTERN.test(base)) continue
    const buildSystem = await inferBuildSystem(fs, path).catch(() => null)
    if (!buildSystem) continue
    const id = uniqueId(base, taken)
    taken.add(id)
    found.push({ id, name: child.name, path, stage: 'idea', buildSystem } as NewEntry)
  }
  return found
}

const STRINGIFY = { flowCollectionPadding: false } as const

/** The manifest's line ending: CRLF when its first line break is one, LF otherwise. */
function detectEol(text: string): '\r\n' | '\n' {
  const i = text.indexOf('\n')
  return i > 0 && text[i - 1] === '\r' ? '\r\n' : '\n'
}

/** The yaml library always emits LF; convert to the manifest's own line ending. */
function withEol(text: string, eol: '\r\n' | '\n'): string {
  return eol === '\n' ? text : text.replace(/\r?\n/g, eol)
}

/** Serialises entries as block-sequence items (formats inline), the way the manifest is written by hand. */
function renderItems(entries: object[], indent: string): string {
  const doc = new Document(entries)
  for (const item of (doc.contents as YAMLSeq).items) {
    if (isMap(item)) {
      const formats = item.get('formats', true)
      if (isSeq(formats)) formats.flow = true
    }
  }
  return doc
    .toString(STRINGIFY)
    .split('\n')
    .map((line) => (line === '' ? line : indent + line))
    .join('\n')
}

/**
 * Byte-preserving append: when `projects` is a non-empty block list, the new items are spliced in right after
 * the last item, so every existing comment, spacing and quote style stays exactly as written. null otherwise.
 */
function spliceIntoBlockSeq(text: string, entries: object[]): string | null {
  const projects = parseDocument(text).get('projects', true)
  if (!isSeq(projects) || projects.flow || projects.items.length === 0) return null
  const last = projects.items[projects.items.length - 1]
  if (!isMap(last) || !last.range) return null
  const at = last.range[1]
  const lineStart = text.lastIndexOf('\n', last.range[0]) + 1
  const dash = /^(\s*)-/.exec(text.slice(lineStart, last.range[0]))
  if (!dash) return null
  const eol = detectEol(text)
  const block = withEol(renderItems(entries, dash[1] ?? ''), eol)
  return text.slice(0, at) + (text[at - 1] === '\n' ? '' : eol) + block + text.slice(at)
}

/** Fallback for an empty or flow-style `projects`: the Document API (comments survive, spacing may normalise). */
function addWithDocument(text: string, entries: object[]): string {
  const doc = parseDocument(text)
  for (const entry of entries) {
    const node = doc.createNode(entry)
    if (isMap(node)) {
      const formats = node.get('formats', true)
      if (isSeq(formats)) formats.flow = true
    }
    doc.addIn(['projects'], node)
  }
  return withEol(doc.toString(STRINGIFY), detectEol(text))
}

/**
 * Finds project folders under the plugins root that plugins.yaml does not list and appends minimal entries
 * (stage idea, formats VST3, inferred buildSystem, no build block). Existing entries are never touched. When
 * `projects` is a non-empty block list the new items are spliced in as text, so everything already in the file
 * stays byte for byte; for an empty or flow-style `projects` the YAML Document API is used instead, which keeps
 * comments but may normalise spacing.
 */
export async function discoverProjects(manifestText: string, fs: FsPort): Promise<DiscoverResult> {
  const parsed = parseManifest(manifestText)
  if (!parsed.ok) return parsed
  const found = await findNew(parsed.manifest, fs)
  if (found.length === 0) return { ok: true, text: manifestText, added: [] }

  const entries = found.map((f) => ({
    id: f.id,
    name: f.name,
    path: f.path,
    stage: 'idea',
    formats: DEFAULT_FORMATS,
    buildSystem: f.buildSystem
  }))
  const text = spliceIntoBlockSeq(manifestText, entries) ?? addWithDocument(manifestText, entries)
  // Never hand back text that would not load again.
  const check = parseManifest(text)
  if (!check.ok) return check
  return { ok: true, text, added: found.map(({ id, name }) => ({ id, name })) }
}

/**
 * Read, discover, then re-read right before writing: if the file changed meanwhile, discover again against
 * the fresh content so a manual edit is never clobbered. Never throws.
 */
export async function discoverAndPersist(ports: { fs: FsPort; manifest: ManifestIo }): Promise<PersistResult> {
  try {
    let text = await ports.manifest.read()
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      const result = await discoverProjects(text, ports.fs)
      if (!result.ok) return result
      if (result.added.length === 0) return { ok: true, added: [] }
      const fresh = await ports.manifest.read()
      if (fresh === text) {
        await ports.manifest.write(result.text)
        return { ok: true, added: result.added }
      }
      text = fresh
    }
    return { ok: false, error: 'plugins.yaml kept changing while discovering projects; try again' }
  } catch (e) {
    return { ok: false, error: `Project discovery failed: ${(e as Error).message}` }
  }
}
