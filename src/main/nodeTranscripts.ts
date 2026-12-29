import { constants } from 'node:fs'
import { copyFile, mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'

/** Where Claude Code keeps its transcripts, one folder per working directory. */
export function claudeProjectsDir(env: NodeJS.ProcessEnv, home: string): string {
  return join(env['CLAUDE_CONFIG_DIR'] || join(home, '.claude'), 'projects')
}

/** Copies a file, creating the destination folder; rejects rather than overwrite. */
export async function copyNewFile(source: string, destination: string): Promise<void> {
  await mkdir(dirname(destination), { recursive: true })
  await copyFile(source, destination, constants.COPYFILE_EXCL)
}
