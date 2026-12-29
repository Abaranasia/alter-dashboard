import { describe, expect, it } from 'vitest'
import { encodeProjectDir, RootHandover, type RootHandoverDeps } from '../src/core/rootHandover'
import { fakeFs } from './fakeFs'

const ROOT = 'C:/plugins'
const PROJECTS = 'C:/cfg/projects'
const ID = '11111111-1111-4111-8111-111111111111'
const SOURCE = `${PROJECTS}/C--plugins/${ID}.jsonl`
const DEST = `${PROJECTS}/C--plugins-Verb/${ID}.jsonl`

const verb = { id: 'verb', path: 'C:/plugins/Verb' }
const old = { id: 'old', path: 'C:/plugins/Old' }

function setup(opts: { files?: Record<string, string>; projects?: { id: string; path: string }[] } = {}) {
  const copies: [string, string][] = []
  const state = { projects: opts.projects ?? [old, verb], discoveries: 0, discoverOk: true, copyError: false }
  const errors: string[] = []
  const deps: RootHandoverDeps = {
    projectsDir: PROJECTS,
    fs: fakeFs(opts.files ?? { [SOURCE]: 'chat' }),
    copy: async (source, destination) => {
      if (state.copyError) throw new Error('EPERM')
      copies.push([source, destination])
    },
    discover: async () => {
      state.discoveries++
      return state.discoverOk ? { ok: true } : { ok: false, error: 'bad manifest' }
    },
    loadProjects: async () => state.projects,
    onError: (error) => errors.push((error as Error).message)
  }
  const handover = new RootHandover(deps)
  const start = (pty = 'pty-1', claudeId = ID, known = ['old'], existing: string[] | null = []): void =>
    handover.start(pty, { claudeId, root: ROOT, knownIds: new Set(known), existingPaths: existing })
  return { handover, start, copies, state, errors }
}

describe('encodeProjectDir', () => {
  it('replaces every non-alphanumeric character with a dash', () => {
    expect(encodeProjectDir('H:\\My Plugins\\verb_2.0')).toBe('H--My-Plugins-verb-2-0')
  })
})

describe('RootHandover', () => {
  it('copies the root transcript into the single new project when the session ends', async () => {
    const t = setup()
    t.start()
    await t.handover.end('pty-1')
    expect(t.copies).toEqual([[SOURCE, DEST]])
  })

  it('hands over only once per session and ignores unknown sessions', async () => {
    const t = setup()
    t.start()
    await t.handover.end('pty-1')
    await t.handover.end('pty-1')
    await t.handover.end('other')
    expect(t.copies).toHaveLength(1)
    expect(t.state.discoveries).toBe(1)
  })

  it.each([
    ['no new project', [old]],
    ['two new projects', [old, verb, { id: 'delay', path: 'C:/plugins/Delay' }]],
    ['a new project outside the root', [old, { id: 'x', path: 'C:/elsewhere/X' }]],
    ['a new project that is the root itself', [old, { id: 'x', path: ROOT }]]
  ])('copies nothing with %s', async (_name, projects) => {
    const t = setup({ projects })
    t.start()
    await t.handover.end('pty-1')
    expect(t.copies).toEqual([])
  })

  it('never copies when root sessions overlapped, even after one of them closed', async () => {
    const t = setup()
    t.start('pty-1')
    t.start('pty-2')
    await t.handover.end('pty-1')
    await t.handover.end('pty-2')
    expect(t.copies).toEqual([])
  })

  it('copies for sessions that ran one after the other', async () => {
    const t = setup()
    t.start('pty-1')
    await t.handover.end('pty-1')
    t.start('pty-2')
    await t.handover.end('pty-2')
    expect(t.copies).toHaveLength(2)
  })

  it('is a silent no-op without a transcript file', async () => {
    const t = setup({ files: { [`${PROJECTS}/C--plugins/other.jsonl`]: 'x' } })
    t.start()
    await t.handover.end('pty-1')
    expect(t.copies).toEqual([])
  })

  it('skips destinations whose encoded name is longer than 200 characters', async () => {
    const t = setup({ projects: [old, { id: 'long', path: `${ROOT}/${'a'.repeat(200)}` }] })
    t.start()
    await t.handover.end('pty-1')
    expect(t.copies).toEqual([])
  })

  it('never rejects when discovery or copying fails', async () => {
    const t = setup()
    t.state.copyError = true
    t.start()
    await expect(t.handover.end('pty-1')).resolves.toBeUndefined()
    t.state.copyError = false
    t.state.discoverOk = false
    t.start('pty-2')
    await t.handover.end('pty-2')
    expect(t.copies).toEqual([])
    expect(t.errors).toEqual(['EPERM', 'bad manifest'])
  })

  it('never rejects when the error sink itself throws', async () => {
    const handover = new RootHandover({
      projectsDir: PROJECTS,
      fs: fakeFs({}),
      copy: async () => undefined,
      discover: async () => ({ ok: false, error: 'x' }),
      loadProjects: async () => [],
      onError: () => {
        throw new Error('sink')
      }
    })
    handover.start('pty-1', { claudeId: ID, root: ROOT, knownIds: new Set(), existingPaths: [] })
    await expect(handover.end('pty-1')).resolves.toBeUndefined()
  })

  it('ignores a folder that was already buildable when the session started, whatever its case', async () => {
    const t = setup()
    t.start('pty-1', ID, ['old'], ['c:\\PLUGINS\\verb'])
    await t.handover.end('pty-1')
    expect(t.copies).toEqual([])
  })

  it('picks the scaffolded project next to an already existing untracked one', async () => {
    const t = setup({ projects: [old, { id: 'delay', path: 'C:/plugins/Delay' }, verb] })
    t.start('pty-1', ID, ['old'], ['C:/plugins/Delay'])
    await t.handover.end('pty-1')
    expect(t.copies).toEqual([[SOURCE, DEST]])
  })

  it('hands nothing over when the folders existing at start could not be listed', async () => {
    const t = setup()
    t.start('pty-1', ID, ['old'], null)
    await t.handover.beforeProjectStart('verb')
    await t.handover.end('pty-1')
    expect(t.copies).toEqual([])
  })

  it('hands over before a candidate project starts while the root session stays live', async () => {
    const t = setup()
    t.start()
    await t.handover.beforeProjectStart('verb')
    expect(t.copies).toEqual([[SOURCE, DEST]])
    expect(t.handover.busy).toBe(true)
  })

  it('does not run discovery before starting a project the session already knew', async () => {
    const t = setup()
    t.start()
    await t.handover.beforeProjectStart('old')
    expect(t.state.discoveries).toBe(0)
    expect(t.copies).toEqual([])
  })

  it('waits for a handover already in flight before a project starts', async () => {
    const t = setup()
    t.start()
    void t.handover.end('pty-1')
    expect(t.handover.busy).toBe(true)
    await t.handover.beforeProjectStart('verb')
    expect(t.copies).toHaveLength(1)
  })

  it('endAll hands over every live session and settles the pending ones', async () => {
    const t = setup()
    t.start()
    await t.handover.endAll()
    expect(t.copies).toHaveLength(1)
    expect(t.handover.busy).toBe(false)
  })
})
