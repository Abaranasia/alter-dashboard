import { describe, expect, it } from 'vitest'
import type { GitStatusResult } from '../src/core/git'
import type { Project } from '../src/core/manifest'
import type { OverviewResult } from '../src/shared/ipc'
import { cardRefreshToken, replaceProjectGit, toProjectOverview } from '../src/shared/overview'

const project = (id: string) => ({ id, name: id }) as unknown as Project
const gitErr = (error: string): GitStatusResult => ({ ok: false, code: 'git-failed', error })

const overview: OverviewResult = {
  ok: true,
  projects: [
    { project: project('a'), git: gitErr('old-a'), canBuild: false },
    { project: project('b'), git: gitErr('old-b'), canBuild: false }
  ]
}

describe('replaceProjectGit', () => {
  it('replaces only the matching project and keeps the others by reference', () => {
    const next = replaceProjectGit(overview, 'b', gitErr('new-b'))
    if (!next?.ok || !overview.ok) throw new Error('expected ok')
    expect(next.projects[1]!.git).toEqual(gitErr('new-b'))
    expect(next.projects[0]).toBe(overview.projects[0])
    expect(overview.projects[1]!.git).toEqual(gitErr('old-b'))
  })

  it('returns the same value for unknown ids, errors and null', () => {
    expect(replaceProjectGit(overview, 'zzz', gitErr('x'))).toBe(overview)
    const failed: OverviewResult = { ok: false, error: 'boom' }
    expect(replaceProjectGit(failed, 'a', gitErr('x'))).toBe(failed)
    expect(replaceProjectGit(null, 'a', gitErr('x'))).toBeNull()
  })
})

describe('cardRefreshToken', () => {
  it('changes when either the global or the per-card counter is bumped', () => {
    const base = cardRefreshToken(0, { a: 0 }, 'a')
    expect(cardRefreshToken(1, { a: 0 }, 'a')).not.toBe(base)
    expect(cardRefreshToken(0, { a: 1 }, 'a')).not.toBe(base)
  })

  it('ignores other cards and defaults to the global token', () => {
    expect(cardRefreshToken(3, { b: 5 }, 'a')).toBe(3)
  })
})

describe('toProjectOverview', () => {
  const git = gitErr('x')
  it('strips the build block (only a boolean reaches the renderer)', () => {
    const p = { ...project('a'), build: { tool: 'cmake', file: 'build', config: 'Release' } } as unknown as Project
    const o = toProjectOverview(p, git)
    expect(o.canBuild).toBe(true)
    expect(o.project).not.toHaveProperty('build')
    expect(o.project).toMatchObject({ id: 'a' })
    expect(JSON.stringify(o)).not.toContain('"build"')
  })
  it('reports canBuild=false without a build block', () => {
    expect(toProjectOverview(project('a'), git).canBuild).toBe(false)
  })
})

describe('toProjectOverview', () => {
  it('keeps the build and validate blocks (and the pluginval path) out of the renderer payload', () => {
    const p = { id: 'a', name: 'a', build: { tool: 'cmake', file: 'b', config: 'Release' }, validate: { pluginval: 'C:\\pv.exe' } } as unknown as Project
    const o = toProjectOverview(p, gitErr('x'))
    expect(o.project).not.toHaveProperty('build')
    expect(o.project).not.toHaveProperty('validate')
    expect(o.canBuild).toBe(true)
  })
})
