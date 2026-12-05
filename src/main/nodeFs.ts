import { readdir, readFile, stat } from 'node:fs/promises'
import type { FsPort } from '../core/fs'

/** Read-only Node adapter for the core FsPort. */
export const nodeFs: FsPort = {
  readFile: (path) => readFile(path, 'utf8'),
  listDir: async (path) =>
    (await readdir(path, { withFileTypes: true })).map((d) => ({ name: d.name, isDirectory: d.isDirectory() })),
  pathExists: (path) =>
    stat(path).then(
      () => true,
      () => false
    ),
  stat: (path) =>
    stat(path).then(
      (s) => ({ mtimeMs: s.mtimeMs, isDirectory: s.isDirectory() }),
      () => null
    )
}
