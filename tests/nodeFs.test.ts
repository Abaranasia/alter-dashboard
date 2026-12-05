import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { nodeFs } from '../src/main/nodeFs'
import { readOpenspec } from '../src/core/openspec'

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
    expect(await nodeFs.listDir(join(dir, 'openspec', 'changes'))).toEqual([{ name: 'a', isDirectory: true }])
    expect(await nodeFs.pathExists(dir)).toBe(true)
    expect(await nodeFs.pathExists(join(dir, 'missing'))).toBe(false)
  })
  it('works end to end with readOpenspec', async () => {
    const r = await readOpenspec(dir, { fs: nodeFs })
    expect(r).toMatchObject({ ok: true, present: true })
    if (r.ok && r.present) expect(r.activeChanges[0]?.progress).toEqual({ done: 1, total: 2 })
  })
})
