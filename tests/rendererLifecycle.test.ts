import { describe, expect, it, vi } from 'vitest'
import { shouldTeardownOnNavigation } from '../src/main/rendererLifecycle'
import { BuildGuard, teardownSessions } from '../src/main/buildGuard'
import { BUILD_MARKERS, VALIDATE_MARKERS } from '../src/main/buildCompletion'

const nav = (o: Partial<Parameters<typeof shouldTeardownOnNavigation>[0]> = {}) =>
  shouldTeardownOnNavigation({ isMainFrame: true, isSameDocument: false, documentsStarted: 1, ...o })

describe('shouldTeardownOnNavigation', () => {
  it('does not tear down on the initial load', () => {
    expect(nav({ documentsStarted: 0 })).toBe(false)
  })
  it('tears down on a reload or new document after the initial load', () => {
    expect(nav()).toBe(true)
    expect(nav({ documentsStarted: 5 })).toBe(true)
  })
  it('ignores same-document navigations (hash, HMR)', () => {
    expect(nav({ isSameDocument: true })).toBe(false)
  })
  it('ignores subframes', () => {
    expect(nav({ isMainFrame: false })).toBe(false)
  })
})

describe('BuildGuard + teardownSessions', () => {
  const fakeSessions = () => {
    const live = new Set<string>()
    return { live, killAll: vi.fn(() => live.clear()) }
  }

  it('kills every session and empties tracker and detectors; idempotent; later start works', async () => {
    const s = fakeSessions()
    const g = new BuildGuard()
    s.live.add('agent').add('b1')
    await g.tryStart('p', () => 'b1')
    expect(g.isRunning('p')).toBe(true)
    teardownSessions(s, g)
    teardownSessions(s, g)
    expect(s.live.size).toBe(0)
    expect(g.isRunning('p')).toBe(false)
    expect(g.feed('b1', `${BUILD_MARKERS.succeeded}\n`)).toBeNull() // detector gone
    expect(await g.tryStart('p', () => 'b2')).toEqual({ ok: true, sessionId: 'b2' })
  })

  it('end(sessionId) removes detector and frees the slot, idempotently', async () => {
    const g = new BuildGuard()
    await g.tryStart('p', () => 'b1')
    g.end('b1')
    g.end('b1')
    expect(g.isRunning('p')).toBe(false)
  })

  it('feed reports completion once, frees the slot and drops the detector', async () => {
    const g = new BuildGuard()
    await g.tryStart('p', () => 'b1')
    expect(g.feed('b1', 'compiling\n')).toBeNull()
    expect(g.feed('b1', `${BUILD_MARKERS.failed}\n`)).toEqual({ ok: false })
    expect(g.isRunning('p')).toBe(false)
    expect(g.feed('b1', `${BUILD_MARKERS.failed}\n`)).toBeNull()
  })

  it('a refused start does not call startFn', async () => {
    const g = new BuildGuard()
    await g.tryStart('p', () => 'b1')
    const fn = vi.fn(() => 'b2')
    expect(await g.tryStart('p', fn)).toEqual({ ok: false })
    expect(fn).not.toHaveBeenCalled()
  })
})

describe('BuildGuard with validation markers', () => {
  it('uses its own markers and ignores the build markers', async () => {
    const g = new BuildGuard(VALIDATE_MARKERS)
    await g.tryStart('p', () => 'v1')
    expect(g.feed('v1', `${BUILD_MARKERS.succeeded}
`)).toBeNull()
    expect(g.isRunning('p')).toBe(true)
    expect(g.feed('v1', `${VALIDATE_MARKERS.failed}
`)).toEqual({ ok: false })
    expect(g.isRunning('p')).toBe(false)
  })
})
