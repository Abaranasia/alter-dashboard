import { describe, expect, it } from 'vitest'
import { claimRootRegistration, countOtherLiveRootTabs, pickRootTabTitle, terminalStore } from '../src/renderer/src/terminalStore'

const one = [{ id: 'p1', name: 'Berlin Synth' }]
const two = [...one, { id: 'p2', name: 'Other' }]

describe('pickRootTabTitle', () => {
  it('returns the project name when exactly one project was added', () => {
    expect(pickRootTabTitle({ kind: 'root' }, one)).toBe('Berlin Synth')
  })
  it('returns null for zero or several added projects', () => {
    expect(pickRootTabTitle({ kind: 'root' }, [])).toBeNull()
    expect(pickRootTabTitle({ kind: 'root' }, two)).toBeNull()
  })
  it('returns null for non-root sessions', () => {
    expect(pickRootTabTitle({ kind: 'agent' }, one)).toBeNull()
    expect(pickRootTabTitle({ kind: 'build' }, one)).toBeNull()
  })
  it('returns null when the tab was already renamed', () => {
    expect(pickRootTabTitle({ kind: 'root', renamed: true }, one)).toBeNull()
  })
  it('returns null when the session no longer exists', () => {
    expect(pickRootTabTitle(undefined, one)).toBeNull()
  })
  it('returns null when other live root tabs could have created the project', () => {
    expect(pickRootTabTitle({ kind: 'root' }, one, 1)).toBeNull()
    expect(pickRootTabTitle({ kind: 'root' }, one, 2)).toBeNull()
  })
  it('names the tab when no other live root tab exists', () => {
    expect(pickRootTabTitle({ kind: 'root' }, one, 0)).toBe('Berlin Synth')
  })
})

describe('countOtherLiveRootTabs', () => {
  const s = (over: { id: string; kind?: 'root' | 'agent'; exited?: boolean; renamed?: boolean }) => ({
    kind: 'root' as const,
    exited: false,
    ...over
  })

  it('counts other root tabs that are still running and unnamed', () => {
    expect(countOtherLiveRootTabs([s({ id: 'a' }), s({ id: 'b' }), s({ id: 'c' })], 'a')).toBe(2)
  })
  it('ignores the session itself', () => {
    expect(countOtherLiveRootTabs([s({ id: 'a' })], 'a')).toBe(0)
  })
  it('ignores exited, already renamed and non-root tabs', () => {
    expect(
      countOtherLiveRootTabs(
        [s({ id: 'a' }), s({ id: 'b', exited: true }), s({ id: 'c', renamed: true }), s({ id: 'd', kind: 'agent' })],
        'a'
      )
    ).toBe(0)
  })
})

describe('terminalStore.rename renamed flag', () => {
  it('starts unrenamed and is set after an actual change', () => {
    terminalStore.add({ id: 'rf1', projectId: null, title: 'old', kind: 'root' })
    expect(terminalStore.get('rf1')?.renamed).toBeFalsy()
    terminalStore.rename('rf1', 'new')
    expect(terminalStore.get('rf1')?.renamed).toBe(true)
    terminalStore.remove('rf1')
  })
  it('stays unset for blank or unchanged titles', () => {
    terminalStore.add({ id: 'rf2', projectId: null, title: 'same', kind: 'root' })
    terminalStore.rename('rf2', '   ')
    terminalStore.rename('rf2', 'same')
    expect(terminalStore.get('rf2')?.renamed).toBeFalsy()
    terminalStore.remove('rf2')
  })
  it('ignores unknown ids', () => {
    expect(() => terminalStore.rename('nope', 'x')).not.toThrow()
  })
})

describe('claimRootRegistration', () => {
  const root = (over: { id?: string; exited?: boolean; kind?: 'root' | 'agent' } = {}) => ({
    id: 'r1',
    kind: 'root' as const,
    exited: false,
    ...over
  })

  it('ignores sessions that are not root tabs', () => {
    expect(claimRootRegistration(root({ kind: 'agent' }), new Set())).toBe(false)
  })
  it('lets a live root session register every time it is left', () => {
    const handled = new Set<string>()
    expect(claimRootRegistration(root(), handled)).toBe(true)
    expect(claimRootRegistration(root(), handled)).toBe(true)
  })
  it('registers an exited root session only once, whichever trigger comes first', () => {
    const handled = new Set<string>()
    expect(claimRootRegistration(root({ exited: true }), handled)).toBe(true)
    expect(claimRootRegistration(root({ exited: true }), handled)).toBe(false)
  })
  it('tracks exited sessions independently by id', () => {
    const handled = new Set<string>()
    expect(claimRootRegistration(root({ id: 'a', exited: true }), handled)).toBe(true)
    expect(claimRootRegistration(root({ id: 'b', exited: true }), handled)).toBe(true)
  })
})
