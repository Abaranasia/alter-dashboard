import nodePath from 'node:path'
import { projectIdSchema } from '../shared/schemas'
import { isInside } from './buildCommand'

type PlatformPath = typeof nodePath
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/

/** `<dir>/<projectId>.png`, or null for any id that is not a plain manifest id or escapes `dir`. */
export function screenshotFilePath(dir: string, projectId: string, path: PlatformPath = nodePath): string | null {
  if (typeof projectId !== 'string' || !projectIdSchema.safeParse(projectId).success || RESERVED.test(projectId)) return null
  const file = path.join(dir, `${projectId}.png`)
  return isInside(dir, file, path) && path.dirname(file) === path.resolve(dir) ? file : null
}
