import { isAbsolute as isPosixAbsolute } from 'node:path/posix'
import { isAbsolute as isWin32Absolute } from 'node:path/win32'
import { parse } from 'yaml'
import { z } from 'zod'

export const STAGES = ['idea', 'alpha', 'beta', 'released'] as const
export const BUILD_SYSTEMS = ['jucer', 'cmake', 'both'] as const

const projectSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/, 'must be lowercase letters, digits or dashes'),
  name: z.string().min(1),
  path: z
    .string()
    .refine((p) => isWin32Absolute(p) || isPosixAbsolute(p), 'path must be absolute'),
  stage: z.enum(STAGES),
  formats: z.array(z.string().min(1)).min(1),
  buildSystem: z.enum(BUILD_SYSTEMS)
})

const manifestSchema = z
  .object({ projects: z.array(projectSchema) })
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
