import { describe, expect, it } from 'vitest'
import { buildingProjectIds, terminalStore, type Session } from '../src/renderer/src/terminalStore'
import type { AlterApi, BuildFinishedEvent } from '../src/shared/ipc'

const s = (over: Partial<Session>): Session => ({
  id: 'x', projectId: 'p', title: 't', kind: 'agent', exited: false, chunks: [], ...over
})

describe('buildingProjectIds', () => {
  it('includes projects with a live, unfinished build session', () => {
    expect(buildingProjectIds([s({ id: '1', projectId: 'a', kind: 'build' })])).toEqual(new Set(['a']))
  })
  it('ignores exited build sessions', () => {
    expect(buildingProjectIds([s({ kind: 'build', exited: true })]).size).toBe(0)
  })
  it('ignores finished build sessions even though the terminal is still open', () => {
    expect(buildingProjectIds([s({ kind: 'build', buildDone: { ok: true } })]).size).toBe(0)
    expect(buildingProjectIds([s({ kind: 'build', buildDone: { ok: false } })]).size).toBe(0)
  })
  it('counts a still-running build of one project but not a finished one of another', () => {
    const ids = buildingProjectIds([
      s({ id: '1', projectId: 'a', kind: 'build', buildDone: { ok: true } }),
      s({ id: '2', projectId: 'b', kind: 'build' })
    ])
    expect(ids).toEqual(new Set(['b']))
  })
  it('ignores agent sessions', () => {
    expect(buildingProjectIds([s({ kind: 'agent' })]).size).toBe(0)
  })
  it('ignores root agent sessions, which belong to no project', () => {
    expect(buildingProjectIds([s({ projectId: null, kind: 'root' })]).size).toBe(0)
  })
  it('a closed (removed) build session no longer counts', () => {
    expect(buildingProjectIds([]).size).toBe(0)
  })
})

describe('terminalStore build:finished handling', () => {
  it('marks only the matching build session as finished and unsubscribes', () => {
    let fire: ((e: BuildFinishedEvent) => void) | undefined
    let unsubscribed = false
    const api = {
      onTerminalData: () => () => {},
      onTerminalExit: () => () => {},
      onBuildFinished: (cb: (e: BuildFinishedEvent) => void) => {
        fire = cb
        return () => {
          unsubscribed = true
        }
      }
    } as unknown as AlterApi
    const detach = terminalStore.attach(api)
    terminalStore.add({ id: 'b1', projectId: 'a', title: 'Build a', kind: 'build' })
    terminalStore.add({ id: 'b2', projectId: 'b', title: 'Build b', kind: 'build' })
    expect(buildingProjectIds(terminalStore.getSnapshot())).toEqual(new Set(['a', 'b']))

    fire?.({ sessionId: 'b1', ok: false })
    fire?.({ sessionId: 'unknown', ok: true })
    expect(terminalStore.get('b1')?.buildDone).toEqual({ ok: false })
    expect(terminalStore.get('b1')?.exited).toBe(false)
    expect(buildingProjectIds(terminalStore.getSnapshot())).toEqual(new Set(['b']))

    detach()
    expect(unsubscribed).toBe(true)
    terminalStore.remove('b1')
    terminalStore.remove('b2')
  })
})
