import { lstat, open, readdir, realpath, stat } from 'node:fs/promises'
import type { FsPort } from '../core/fs'

/** Largest file nodeFs.readFile will return; anything bigger is rejected, not truncated. */
export const MAX_READ_BYTES = 1024 * 1024

/**
 * Reads a small regular file. Symlinks/junctions and non-regular files (directories, FIFOs, devices) are
 * refused, and the size cap is enforced on the opened handle so a file that grows after the check is
 * rejected instead of read.
 */
async function readSmallFile(path: string): Promise<string> {
  const link = await lstat(path)
  if (link.isSymbolicLink()) throw new Error(`Refusing to read a symbolic link: ${path}`)
  if (!link.isFile()) throw new Error(`Not a regular file: ${path}`)
  const handle = await open(path, 'r')
  try {
    const st = await handle.stat()
    if (!st.isFile()) throw new Error(`Not a regular file: ${path}`)
    if (st.size > MAX_READ_BYTES) throw new Error(`File too large (over ${MAX_READ_BYTES} bytes): ${path}`)
    const buf = Buffer.alloc(st.size + 1)
    const { bytesRead } = await handle.read(buf, 0, buf.length, 0)
    if (bytesRead > st.size) throw new Error(`File changed while reading: ${path}`)
    return buf.toString('utf8', 0, bytesRead)
  } finally {
    await handle.close()
  }
}

/** Read-only Node adapter for the core FsPort. */
export const nodeFs: FsPort = {
  readFile: readSmallFile,
  listDir: async (path) =>
    (await readdir(path, { withFileTypes: true })).map((d) => {
      const isSymbolicLink = d.isSymbolicLink()
      return { name: d.name, isDirectory: d.isDirectory() && !isSymbolicLink, isSymbolicLink }
    }),
  pathExists: (path) =>
    stat(path).then(
      () => true,
      () => false
    ),
  stat: (path) =>
    stat(path).then(
      (s) => ({ mtimeMs: s.mtimeMs, isDirectory: s.isDirectory() }),
      () => null
    ),
  lstat: (path) =>
    lstat(path).then(
      (s) => ({ mtimeMs: s.mtimeMs, isDirectory: s.isDirectory(), isFile: s.isFile(), isSymbolicLink: s.isSymbolicLink() }),
      () => null
    ),
  realpath: (path) => realpath(path)
}
