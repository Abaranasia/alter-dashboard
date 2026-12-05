import { mkdtemp, mkdir, writeFile, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { nodeFs } from '../src/main/nodeFs'
import { readOpenspec } from '../src/core/openspec'
import { readRoadmap } from '../src/core/roadmap'
import { findLatestStandalone } from '../src/core/standaloneBuild'

let dir: string
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'alter-nodefs-'))
  await mkdir(join(dir, 'openspec', 'changes', 'a'), { recursive: true })
  await writeFile(join(dir, 'openspec', 'changes', 'a', 'tasks.md'), '- [x] one\n- [ ] two\n')
})
afterAll(() => rm(dir, { recursive: true, force: true }))

describe('nodeFs', () => {
  it('reads files, lists dirs with kinds and checks existence', async () => {
    expect(await nodeFs.readFile(join(dir, 'openspec', 'changes', 'a', 'tasks.md'))).toContain('one')
    expect(await nodeFs.listDir(join(dir, 'openspec', 'changes'))).toEqual([{ name: 'a', isDirectory: true, isSymbolicLink: false }])
    expect(await nodeFs.pathExists(dir)).toBe(true)
    expect(await nodeFs.pathExists(join(dir, 'missing'))).toBe(false)
  })
  it('works end to end with readOpenspec', async () => {
    const r = await readOpenspec(dir, { fs: nodeFs })
    expect(r).toMatchObject({ ok: true, present: true })
    if (r.ok && r.present) expect(r.activeChanges[0]?.progress).toEqual({ done: 1, total: 2 })
  })
  describe('readFile hardening', () => {
    const MB = 1024 * 1024
    it('reads a file of exactly 1 MB but rejects one byte more', async () => {
      await writeFile(join(dir, 'exact.md'), 'a'.repeat(MB))
      await writeFile(join(dir, 'big.md'), 'a'.repeat(MB + 1))
      expect((await nodeFs.readFile(join(dir, 'exact.md'))).length).toBe(MB)
      await expect(nodeFs.readFile(join(dir, 'big.md'))).rejects.toThrow(/too large/i)
    })

    it('rejects a directory', async () => {
      await expect(nodeFs.readFile(join(dir, 'openspec'))).rejects.toThrow(/regular file/i)
    })

    it('refuses to read through a file symlink (skipped when the OS denies symlinks)', async (ctx) => {
      await writeFile(join(dir, 'secret.txt'), 'top secret')
      try {
        await symlink(join(dir, 'secret.txt'), join(dir, 'ROADMAP.link.md'), 'file')
      } catch {
        return ctx.skip()
      }
      await expect(nodeFs.readFile(join(dir, 'ROADMAP.link.md'))).rejects.toThrow(/symbolic link/i)
    })

    it('surfaces an oversized ROADMAP.md as an error result and a huge tasks.md as null progress', async () => {
      const p = await mkdtemp(join(tmpdir(), 'alter-nodefs-big-'))
      try {
        await writeFile(join(p, 'ROADMAP.md'), '- [x] a\n' + 'x'.repeat(MB))
        await mkdir(join(p, 'openspec', 'changes', 'c'), { recursive: true })
        await writeFile(join(p, 'openspec', 'changes', 'c', 'tasks.md'), '- [x] a\n' + 'x'.repeat(MB))
        const road = await readRoadmap(p, { fs: nodeFs })
        expect(road.ok).toBe(false)
        if (!road.ok) expect(road.error).toMatch(/too large/i)
        const spec = await readOpenspec(p, { fs: nodeFs })
        expect(spec).toMatchObject({ ok: true, present: true })
        if (spec.ok && spec.present) expect(spec.activeChanges[0]).toMatchObject({ name: 'c', progress: null })
      } finally {
        await rm(p, { recursive: true, force: true })
      }
    })
  })

  describe('link detection', () => {
    it('lstat reports regular files and directories as non-links', async () => {
      expect(await nodeFs.lstat(join(dir, 'exact.md').replace('exact.md', 'openspec'))).toMatchObject({ isDirectory: true, isFile: false, isSymbolicLink: false })
      expect(await nodeFs.lstat(join(dir, 'openspec', 'changes', 'a', 'tasks.md'))).toMatchObject({ isFile: true, isSymbolicLink: false })
      expect(await nodeFs.lstat(join(dir, 'nope'))).toBeNull()
    })

    it('treats a directory junction as a link in lstat/listDir and the finder never follows it', async () => {
      const p = await mkdtemp(join(tmpdir(), 'alter-nodefs-junction-'))
      try {
        const outside = join(p, 'outside')
        await mkdir(outside, { recursive: true })
        await writeFile(join(outside, 'Evil.exe'), 'x')
        const sa = join(p, 'proj', 'Builds', 'VisualStudio2026', 'x64', 'Release')
        await mkdir(sa, { recursive: true })
        await symlink(outside, join(sa, 'Standalone Plugin'), 'junction')
        expect(await nodeFs.lstat(join(sa, 'Standalone Plugin'))).toMatchObject({ isSymbolicLink: true })
        const entry = (await nodeFs.listDir(sa)).find((e) => e.name === 'Standalone Plugin')
        expect(entry?.isSymbolicLink).toBe(true)
        expect(await findLatestStandalone(join(p, 'proj'), nodeFs)).toEqual({ ok: true, present: false })
      } finally {
        await rm(p, { recursive: true, force: true })
      }
    })

    it('realpath resolves through links', async () => {
      const p = await mkdtemp(join(tmpdir(), 'alter-nodefs-real-'))
      try {
        await mkdir(join(p, 'real'))
        await symlink(join(p, 'real'), join(p, 'jn'), 'junction')
        expect(await nodeFs.realpath(join(p, 'jn'))).toBe(await nodeFs.realpath(join(p, 'real')))
      } finally {
        await rm(p, { recursive: true, force: true })
      }
    })
  })
})
