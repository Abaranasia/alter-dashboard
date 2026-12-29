import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { copyFile, mkdir, readFile, rename, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'

/** Where Claude Code keeps its transcripts, one folder per working directory. */
export function claudeProjectsDir(env: NodeJS.ProcessEnv, home: string): string {
  return join(env['CLAUDE_CONFIG_DIR'] || join(home, '.claude'), 'projects')
}

/**
 * Copies an append-only transcript, creating the destination folder. An existing destination is replaced
 * (temp file, then rename) only when it is a strict prefix of the source; otherwise it is left as it is.
 */
export async function copyTranscript(source: string, destination: string): Promise<void> {
  await mkdir(dirname(destination), { recursive: true })
  try {
    await copyFile(source, destination, constants.COPYFILE_EXCL)
    return
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
  }
  const tmp = `${destination}.${randomUUID()}.tmp`
  try {
    // Compare the snapshot that would be installed: the source may still be growing.
    await copyFile(source, tmp)
    const next = await readFile(tmp)
    const current = await readFile(destination)
    if (next.length > current.length && next.subarray(0, current.length).equals(current)) await rename(tmp, destination)
  } finally {
    await rm(tmp, { force: true })
  }
}
