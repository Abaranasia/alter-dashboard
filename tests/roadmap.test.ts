import { describe, expect, it } from 'vitest'
import { parseRoadmap, readRoadmap } from '../src/core/roadmap'
import { fakeFs } from './fakeFs'

describe('parseRoadmap', () => {
  it('counts checkboxes per heading section and overall', () => {
    const r = parseRoadmap('# Roadmap\n\n## Phase 1\n- [x] a\n- [ ] b\n\n## Phase 2\n- [ ] c\n')
    expect(r.sections).toEqual([
      { title: 'Roadmap', done: 0, total: 0 },
      { title: 'Phase 1', done: 1, total: 2 },
      { title: 'Phase 2', done: 0, total: 1 }
    ])
    expect(r.done).toBe(1)
    expect(r.total).toBe(3)
  })

  it('handles empty text', () => {
    expect(parseRoadmap('')).toEqual({ sections: [], done: 0, total: 0 })
  })

  it('handles CRLF line endings and strips trailing hashes', () => {
    const r = parseRoadmap('## Alpha ##\r\n- [X] a\r\n- [ ] b\r\n')
    expect(r.sections).toEqual([{ title: 'Alpha', done: 1, total: 2 }])
  })

  it('counts nested checkboxes and other bullet markers', () => {
    const r = parseRoadmap('## P\n- [x] a\n  - [ ] a1\n    * [x] a2\n1. [ ] numbered\n+ [x] plus\n')
    expect(r.sections[0]).toEqual({ title: 'P', done: 3, total: 5 })
  })

  it('ignores checkboxes and headings inside fenced code blocks', () => {
    const text = '## P\n- [x] real\n```md\n## Fake\n- [ ] fake\n```\n~~~\n- [x] fake2\n~~~\n- [ ] real2\n'
    const r = parseRoadmap(text)
    expect(r.sections).toEqual([{ title: 'P', done: 1, total: 2 }])
  })

  it('does not close a fence with a different marker', () => {
    const r = parseRoadmap('## P\n```\n- [ ] a\n~~~\n- [ ] b\n```\n- [x] c\n')
    expect(r.sections[0]).toEqual({ title: 'P', done: 1, total: 1 })
  })

  it('ignores plain bullets and malformed boxes', () => {
    const r = parseRoadmap('## P\n- item\n- [] nope\n- [y] nope\n-[x] nope\n- [x]\n')
    expect(r.sections[0]).toEqual({ title: 'P', done: 1, total: 1 })
  })

  it('keeps checkboxes before any heading in an untitled section', () => {
    const r = parseRoadmap('- [x] a\n## P\n- [ ] b\n')
    expect(r.sections).toEqual([
      { title: '', done: 1, total: 1 },
      { title: 'P', done: 0, total: 1 }
    ])
    expect(r.total).toBe(2)
  })
})

describe('readRoadmap', () => {
  it('returns present:false when ROADMAP.md is missing', async () => {
    const r = await readRoadmap('/p', { fs: fakeFs({}) })
    expect(r).toEqual({ ok: true, present: false })
  })

  it('reads and parses an existing roadmap', async () => {
    const fs = fakeFs({ '/p/ROADMAP.md': '## A\n- [x] a\n' })
    const r = await readRoadmap('/p', { fs })
    expect(r).toEqual({ ok: true, present: true, sections: [{ title: 'A', done: 1, total: 1 }], done: 1, total: 1 })
  })

  it('joins with backslashes for Windows project paths', async () => {
    const fs = fakeFs({ 'C:\\p\\ROADMAP.md': '## A\n- [ ] a\n' })
    const r = await readRoadmap('C:\\p\\', { fs })
    expect(r).toMatchObject({ ok: true, present: true, total: 1 })
  })

  it('reports an error result when the file exists but cannot be read', async () => {
    const fs = fakeFs({ '/p/ROADMAP.md': 'x' }, { failRead: ['/p/ROADMAP.md'] })
    const r = await readRoadmap('/p', { fs })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toContain('ROADMAP.md')
  })

  it('never throws when pathExists rejects', async () => {
    const fs = { ...fakeFs({}), pathExists: async () => { throw new Error('boom') } }
    const r = await readRoadmap('/p', { fs })
    expect(r.ok).toBe(false)
  })
})
