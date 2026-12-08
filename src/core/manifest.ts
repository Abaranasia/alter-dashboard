import { isAbsolute as isPosixAbsolute } from 'node:path/posix'
import { isAbsolute as isWin32Absolute } from 'node:path/win32'
import { parse } from 'yaml'
import { z } from 'zod'

export const STAGES = ['idea', 'alpha', 'beta', 'released'] as const
export const BUILD_SYSTEMS = ['jucer', 'cmake', 'both'] as const

export const BUILD_TOOLS = ['msbuild', 'cmake'] as const

/** Normalises a project-relative path to forward slashes; null when it is not strictly relative. */
function normalizeRelativePath(raw: string): string | null {
  if (raw.trim() === '' || raw.includes('\0')) return null
  if (/^[\\/]/.test(raw) || /^[A-Za-z]:/.test(raw)) return null // absolute, UNC, drive letter
  if (isWin32Absolute(raw) || isPosixAbsolute(raw)) return null
  const segments = raw.split(/[\\/]+/)
  if (segments.includes('..')) return null
  return segments.filter((s) => s !== '' && s !== '.').join('/') || '.'
}

const relativeFile = z.string().transform((raw, ctx) => {
  const normalized = normalizeRelativePath(raw)
  if (normalized === null) {
    ctx.addIssue({ code: 'custom', message: 'must be a non-empty relative path inside the project (no "..", drive or UNC)' })
    return z.NEVER
  }
  return normalized
})

const buildSchema = z
  .object({
    tool: z.enum(BUILD_TOOLS),
    file: relativeFile,
    config: z.string().regex(/^[A-Za-z]+$/, 'letters only').default('Release'),
    target: z
      .string()
      .regex(/^[A-Za-z0-9_.-]+$/, 'letters, digits, "_", "." or "-" only')
      .refine((t) => !t.startsWith('-'), 'must not start with "-"')
      .optional()
  })
  .strict()

export type BuildSpec = z.infer<typeof buildSchema>

const absolutePath = z.string().refine((p) => isWin32Absolute(p) || isPosixAbsolute(p), 'path must be absolute')

/** Optional plugin validation settings; pluginval defaults to the one found on PATH. */
const validateSchema = z.object({ pluginval: absolutePath.optional() }).strict()

const projectSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/, 'must be lowercase letters, digits or dashes'),
  name: z.string().min(1),
  path: z
    .string()
    .refine((p) => isWin32Absolute(p) || isPosixAbsolute(p), 'path must be absolute'),
  stage: z.enum(STAGES),
  formats: z.array(z.string().min(1)).min(1),
  buildSystem: z.enum(BUILD_SYSTEMS),
  build: buildSchema.optional(),
  validate: validateSchema.optional()
})

const manifestSchema = z
  .object({ root: absolutePath.optional(), projects: z.array(projectSchema) })
  .superRefine((m, ctx) => {
    const seen = new Set<string>()
    m.projects.forEach((p, i) => {
      if (seen.has(p.id)) {
        ctx.addIssue({ code: 'custom', path: ['projects', i, 'id'], message: `duplicate id "${p.id}"` })
      }
      seen.add(p.id)
    })
  })

export type Project = z.infer<typeof projectSchema>
export type Manifest = z.infer<typeof manifestSchema>
export type ManifestResult = { ok: true; manifest: Manifest } | { ok: false; error: string }

export type ReadFile = (path: string) => Promise<string>

export function parseManifest(text: string): ManifestResult {
  let raw: unknown
  try {
    raw = parse(text)
  } catch (e) {
    return { ok: false, error: `Invalid YAML: ${(e as Error).message}` }
  }
  const result = manifestSchema.safeParse(raw)
  if (!result.success) {
    const lines = result.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`)
    return { ok: false, error: `Invalid manifest:\n${lines.join('\n')}` }
  }
  return { ok: true, manifest: result.data }
}

export async function loadManifest(path: string, readFile: ReadFile): Promise<ManifestResult> {
  let text: string
  try {
    text = await readFile(path)
  } catch (e) {
    return { ok: false, error: `Cannot read manifest ${path}: ${(e as Error).message}` }
  }
  return parseManifest(text)
}
