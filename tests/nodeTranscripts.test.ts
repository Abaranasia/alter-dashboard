import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { claudeProjectsDir, copyNewFile } from '../src/main/nodeTranscripts'

let dir = ''
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'alter-transcripts-'))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe('copyNewFile', () => {
  it('creates the destination folder, copies and keeps the source', async () => {
    const source = join(dir, 'a.jsonl')
    await writeFile(source, 'chat')
    await copyNewFile(source, join(dir, 'new', 'a.jsonl'))
    expect(await readFile(join(dir, 'new', 'a.jsonl'), 'utf8')).toBe('chat')
    expect(await readFile(source, 'utf8')).toBe('chat')
  })

  it('never overwrites an existing destination', async () => {
    await writeFile(join(dir, 'a'), 'new')
    await writeFile(join(dir, 'b'), 'keep')
    await expect(copyNewFile(join(dir, 'a'), join(dir, 'b'))).rejects.toThrow()
    expect(await readFile(join(dir, 'b'), 'utf8')).toBe('keep')
  })
})

describe('claudeProjectsDir', () => {
  it('prefers CLAUDE_CONFIG_DIR over the home folder', () => {
    expect(claudeProjectsDir({ CLAUDE_CONFIG_DIR: dir }, 'home')).toBe(join(dir, 'projects'))
    expect(claudeProjectsDir({}, 'home')).toBe(join('home', '.claude', 'projects'))
  })
})
