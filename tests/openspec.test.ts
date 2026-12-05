import { describe, expect, it } from 'vitest'
import { readOpenspec } from '../src/core/openspec'
import { fakeFs } from './fakeFs'

const P = '/p'
const run = (files: Record<string, string>, opts?: { failRead?: string[] }) =>
  readOpenspec(P, { fs: fakeFs(files, opts) })

describe('readOpenspec', () => {
  it('returns present:false when openspec/ is absent', async () => {
    expect(await run({ '/p/README.md': 'x' })).toEqual({ ok: true, present: false })
  })

  it('returns an empty summary for an empty openspec dir', async () => {
    const r = await run({ '/p/openspec/.keep': '' })
    expect(r).toEqual({
      ok: true,
      present: true,
      hasConfig: false,
      activeChanges: [],
      archived: { count: 0, latest: null },
      specs: []
    })
  })

  it('detects config.yaml', async () => {
    const r = await run({ '/p/openspec/config.yaml': 'schema: x' })
    expect(r).toMatchObject({ present: true, hasConfig: true })
  })

  it('lists active changes with artifacts and task progress', async () => {
    const r = await run({
      '/p/openspec/changes/add-knob/proposal.md': '# p',
      '/p/openspec/changes/add-knob/design.md': '# d',
      '/p/openspec/changes/add-knob/tasks.md': '## T\n- [x] a\n- [ ] b\n- [x] c\n',
      '/p/openspec/changes/add-knob/specs/knob/spec.md': 's',
      '/p/openspec/changes/add-knob/verify-report-1.md': 'v',
      '/p/openspec/changes/add-knob/verify-report-2.md': 'v',
      '/p/openspec/changes/add-knob/notes.txt': 'ignored',
      '/p/openspec/changes/fix-bug/explore.md': 'e'
    })
    if (!r.ok || !r.present) throw new Error('expected present result')
    expect(r.activeChanges).toEqual([
      {
        name: 'add-knob',
        artifacts: ['proposal', 'design', 'tasks', 'specs', 'verify-report'],
        progress: { done: 2, total: 3 }
      },
      { name: 'fix-bug', artifacts: ['explore'], progress: null }
    ])
  })

  it('does not treat changes/archive as an active change', async () => {
    const r = await run({
      '/p/openspec/changes/archive/2026-01-02-old/proposal.md': 'x',
      '/p/openspec/changes/live/proposal.md': 'x'
    })
    if (!r.ok || !r.present) throw new Error('expected present result')
    expect(r.activeChanges.map((c) => c.name)).toEqual(['live'])
    expect(r.archived.count).toBe(1)
  })

  it('picks the latest archived change by date prefix, not by name', async () => {
    const r = await run({
      '/p/openspec/changes/archive/2026-03-01-zeta/a.md': '',
      '/p/openspec/changes/archive/2026-11-15-alpha/a.md': '',
      '/p/openspec/changes/archive/2025-12-31-omega/a.md': '',
      '/p/openspec/changes/archive/zzz-undated/a.md': ''
    })
    if (!r.ok || !r.present) throw new Error('expected present result')
    expect(r.archived).toEqual({ count: 4, latest: '2026-11-15-alpha' })
  })

  it('falls back to alphabetical latest when no archive entry has a date prefix', async () => {
    const r = await run({
      '/p/openspec/changes/archive/b/a.md': '',
      '/p/openspec/changes/archive/a/a.md': ''
    })
    if (!r.ok || !r.present) throw new Error('expected present result')
    expect(r.archived).toEqual({ count: 2, latest: 'b' })
  })

  it('lists spec capabilities (directories only), sorted', async () => {
    const r = await run({
      '/p/openspec/specs/zoom/spec.md': '',
      '/p/openspec/specs/audio/spec.md': '',
      '/p/openspec/specs/README.md': ''
    })
    if (!r.ok || !r.present) throw new Error('expected present result')
    expect(r.specs).toEqual(['audio', 'zoom'])
  })

  it('parses tasks.md with CRLF and nested checkboxes', async () => {
    const r = await run({
      '/p/openspec/changes/c/tasks.md': '- [x] a\r\n  - [ ] a1\r\n  - [x] a2\r\n'
    })
    if (!r.ok || !r.present) throw new Error('expected present result')
    expect(r.activeChanges[0]!.progress).toEqual({ done: 2, total: 3 })
  })

  it('ignores checkboxes inside fenced code in tasks.md', async () => {
    const r = await run({
      '/p/openspec/changes/c/tasks.md': '- [x] a\n```\n- [ ] example\n```\n'
    })
    if (!r.ok || !r.present) throw new Error('expected present result')
    expect(r.activeChanges[0]!.progress).toEqual({ done: 1, total: 1 })
  })

  it('gives null progress for a tasks.md with no checkboxes', async () => {
    const r = await run({ '/p/openspec/changes/c/tasks.md': '# Tasks\nTODO: write these\n' })
    if (!r.ok || !r.present) throw new Error('expected present result')
    expect(r.activeChanges[0]).toMatchObject({ artifacts: ['tasks'], progress: null })
  })

  it('gives null progress for an empty tasks.md', async () => {
    const r = await run({ '/p/openspec/changes/c/tasks.md': '' })
    if (!r.ok || !r.present) throw new Error('expected present result')
    expect(r.activeChanges[0]!.progress).toBeNull()
  })

  it('gives null progress when tasks.md cannot be read, without failing the result', async () => {
    const path = '/p/openspec/changes/c/tasks.md'
    const r = await run({ [path]: '- [x] a' }, { failRead: [path] })
    if (!r.ok || !r.present) throw new Error('expected present result')
    expect(r.activeChanges[0]).toMatchObject({ name: 'c', progress: null })
  })

  it('uses backslash separators for Windows project paths', async () => {
    const fs = fakeFs({ 'C:\\p\\openspec\\config.yaml': 'x' })
    const calls: string[] = []
    const spy = { ...fs, pathExists: (p: string) => (calls.push(p), fs.pathExists(p)) }
    await readOpenspec('C:\\p', { fs: spy })
    expect(calls[0]).toBe('C:\\p\\openspec')
  })

  it('returns an error result (never throws) when listing the openspec dir fails', async () => {
    const fs = { ...fakeFs({}), pathExists: async () => true }
    const r = await readOpenspec(P, { fs })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toContain('openspec')
  })
})
