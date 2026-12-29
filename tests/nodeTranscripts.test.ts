import { mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { claudeProjectsDir, copyTranscript } from '../src/main/nodeTranscripts'

vi.mock('node:fs/promises', async (original) => {
  const real = await original<typeof import('node:fs/promises')>()
  return { ...real, rename: vi.fn(real.rename) }
})

let dir = ''
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'alter-transcripts-'))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe('copyTranscript', () => {
  it('creates the destination folder, copies and keeps the source', async () => {
    const source = join(dir, 'a.jsonl')
    await writeFile(source, 'chat')
    await copyTranscript(source, join(dir, 'new', 'a.jsonl'))
    expect(await readFile(join(dir, 'new', 'a.jsonl'), 'utf8')).toBe('chat')
    expect(await readFile(source, 'utf8')).toBe('chat')
  })

  const copyOver = async (source: string, destination: string): Promise<string> => {
    await writeFile(join(dir, 'a'), source)
    await writeFile(join(dir, 'b'), destination)
    await copyTranscript(join(dir, 'a'), join(dir, 'b'))
    expect((await readdir(dir)).sort()).toEqual(['a', 'b'])
    return readFile(join(dir, 'b'), 'utf8')
  }

  it('replaces a destination that is a prefix of the source', async () => {
    expect(await copyOver('one\ntwo\n', 'one\n')).toBe('one\ntwo\n')
  })

  it.each([
    ['has diverged', 'one\ntwo\n', 'one\nmine\n'],
    ['is longer', 'one\n', 'one\ntwo\n'],
    ['has diverged and is shorter', 'one\ntwo\n', 'x\n'],
    ['is identical', 'one\n', 'one\n']
  ])('leaves a destination that %s alone', async (_name, source, destination) => {
    expect(await copyOver(source, destination)).toBe(destination)
  })

  it('keeps the destination whole and removes the temp file when the replace fails', async () => {
    vi.mocked(rename).mockRejectedValueOnce(new Error('EPERM'))
    await expect(copyOver('one\ntwo\n', 'one\n')).rejects.toThrow('EPERM')
    expect(await readFile(join(dir, 'b'), 'utf8')).toBe('one\n')
    expect((await readdir(dir)).sort()).toEqual(['a', 'b'])
  })

  it('rejects errors other than an existing destination', async () => {
    await mkdir(join(dir, 'out'))
    await expect(copyTranscript(join(dir, 'missing'), join(dir, 'out', 'a'))).rejects.toThrow('ENOENT')
  })
})

describe('claudeProjectsDir', () => {
  it('prefers CLAUDE_CONFIG_DIR over the home folder', () => {
    expect(claudeProjectsDir({ CLAUDE_CONFIG_DIR: dir }, 'home')).toBe(join(dir, 'projects'))
    expect(claudeProjectsDir({}, 'home')).toBe(join('home', '.claude', 'projects'))
  })
})
