import { describe, expect, it } from 'vitest'
import { extractFeatureSubjects, readGitStatus, type GitRunner } from '../src/core/git'

type Handler = string | Error | ((args: string[]) => string)

/** Fake runner keyed by the first git args joined with spaces (prefix match). */
function fakeGit(table: Record<string, Handler>): GitRunner {
  return async (_cwd, args) => {
    const key = Object.keys(table).find((k) => args.join(' ').startsWith(k))
    if (key === undefined) throw new Error(`unexpected git call: ${args.join(' ')}`)
    const h = table[key]!
    if (h instanceof Error) throw h
    return typeof h === 'function' ? h(args) : h
  }
}

const healthy: Record<string, Handler> = {
  'rev-parse --is-inside-work-tree': 'true\n',
  'symbolic-ref': 'main\n',
  'rev-parse --verify': 'abc1234\n',
  'log -1': 'abc1234\x1f2026-12-05T10:00:00+01:00\x1ffeat: add thing\n',
  'status --porcelain': ' M a.cpp\n?? b.cpp\n',
  'describe': 'v1.2.0\n',
  'log -n': 'fix: x\nfeat(ui): knob\ndocs: y\nfeat: first\n'
}
const deps = (git: GitRunner, exists = true) => ({ git, pathExists: () => exists })

describe('extractFeatureSubjects', () => {
  it('keeps feat and feat(scope), drops others, limits count', () => {
    const subjects = ['fix: a', 'feat: b', 'feat(x): c', 'feature: no', 'feat!: d', 'chore: e', 'feat(y): f']
    expect(extractFeatureSubjects(subjects, 3)).toEqual(['feat: b', 'feat(x): c', 'feat!: d'])
  })
  it('returns empty for no matches', () => {
    expect(extractFeatureSubjects(['fix: a'], 5)).toEqual([])
  })
})

describe('readGitStatus', () => {
  it('returns a full status for a healthy repo', async () => {
    const r = await readGitStatus('/p', deps(fakeGit(healthy)))
    expect(r).toEqual({
      ok: true,
      branch: 'main',
      detached: false,
      lastCommit: { hash: 'abc1234', date: '2026-12-05T10:00:00+01:00', subject: 'feat: add thing' },
      dirty: true,
      changedFiles: 2,
      tag: 'v1.2.0',
      latestFeatures: ['feat(ui): knob', 'feat: first']
    })
  })

  it('reports a missing path', async () => {
    const r = await readGitStatus('/nope', deps(fakeGit(healthy), false))
    expect(r).toMatchObject({ ok: false, code: 'path-missing' })
  })

  it('reports a non-git folder', async () => {
    const git = fakeGit({ ...healthy, 'rev-parse --is-inside-work-tree': new Error('fatal: not a git repository') })
    const r = await readGitStatus('/p', deps(git))
    expect(r).toMatchObject({ ok: false, code: 'not-a-repo' })
  })

  it('handles no tags (describe fails)', async () => {
    const git = fakeGit({ ...healthy, describe: new Error('fatal: No names found') })
    const r = await readGitStatus('/p', deps(git))
    expect(r).toMatchObject({ ok: true, tag: null })
  })

  it('handles a clean tree', async () => {
    const git = fakeGit({ ...healthy, 'status --porcelain': '' })
    const r = await readGitStatus('/p', deps(git))
    expect(r).toMatchObject({ ok: true, dirty: false, changedFiles: 0 })
  })

  it('handles detached HEAD', async () => {
    const git = fakeGit({ ...healthy, 'symbolic-ref': new Error('fatal: ref HEAD is not a symbolic ref') })
    const r = await readGitStatus('/p', deps(git))
    expect(r).toMatchObject({ ok: true, branch: 'abc1234', detached: true })
  })

  it('handles an empty repo (no commits)', async () => {
    const git = fakeGit({
      ...healthy,
      'rev-parse --verify': new Error('fatal: Needed a single revision'),
      'log -1': new Error('fatal: no commits yet'),
      'log -n': new Error('fatal: no commits yet'),
      describe: new Error('fatal: no commits')
    })
    const r = await readGitStatus('/p', deps(git))
    expect(r).toMatchObject({ ok: true, branch: 'main', lastCommit: null, tag: null, latestFeatures: [] })
  })

  it('never throws on unexpected failures', async () => {
    const git: GitRunner = async () => {
      throw new Error('boom')
    }
    const r = await readGitStatus('/p', deps(git))
    expect(r.ok).toBe(false)
  })
})
