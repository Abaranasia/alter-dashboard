import { z } from 'zod'

/** IPC payload validation (main process only; keep zod out of the preload bundle). */
export const projectIdSchema = z.string().regex(/^[a-z0-9][a-z0-9-]*$/).max(64)
export const sessionIdSchema = z.string().min(1).max(64)

export const startPayload = z.object({
  projectId: projectIdSchema,
  task: z.string().min(1).max(8000).optional()
})
export const openFolderPayload = z.object({ projectId: projectIdSchema })
/** Read-only project queries: the renderer supplies only the id; main resolves the path. */
export const projectReadPayload = z.object({ projectId: projectIdSchema }).strict()
export const inputPayload = z.object({ sessionId: sessionIdSchema, data: z.string().max(1_000_000) })
export const resizePayload = z.object({
  sessionId: sessionIdSchema,
  cols: z.number().int().min(1).max(1000),
  rows: z.number().int().min(1).max(1000)
})
export const killPayload = z.object({ sessionId: sessionIdSchema })

