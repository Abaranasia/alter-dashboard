import { describe, expect, it, vi } from 'vitest'
import { BuildTracker } from '../src/main/buildTracker'

describe('BuildTracker', () => {
  it('refuses a second start for the same project while running, without calling startFn', async () => {
    const t = new BuildTracker()
    expect(await t.tryStart('a', () => 's1')).toEqual({ ok: true, sessionId: 's1' })
    const second = vi.fn(() => 's2')
    expect(await t.tryStart('a', second)).toEqual({ ok: false })
    expect(second).not.toHaveBeenCalled()
    expect(t.isRunning('a')).toBe(true)
  })

  it('allows a new start after the session exits', async () => {
    const t = new BuildTracker()
    await t.tryStart('a', () => 's1')
    t.release('s1')
    expect(t.isRunning('a')).toBe(false)
    expect(await t.tryStart('a', () => 's2')).toEqual({ ok: true, sessionId: 's2' })
  })

  it('releases when startFn throws and rethrows the error', async () => {
    const t = new BuildTracker()
    await expect(t.tryStart('a', () => { throw new Error('boom') })).rejects.toThrow('boom')
    expect(t.isRunning('a')).toBe(false)
    expect(await t.tryStart('a', () => 's2')).toEqual({ ok: true, sessionId: 's2' })
  })

  it('releases when startFn rejects', async () => {
    const t = new BuildTracker()
    await expect(t.tryStart('a', () => Promise.reject(new Error('nope')))).rejects.toThrow('nope')
    expect(t.isRunning('a')).toBe(false)
  })

  it('reserves the project while an async startFn is pending', async () => {
    const t = new BuildTracker()
    let finish!: (id: string) => void
    const first = t.tryStart('a', () => new Promise<string>((r) => (finish = r)))
    expect(await t.tryStart('a', () => 'x')).toEqual({ ok: false })
    finish('s1')
    expect(await first).toEqual({ ok: true, sessionId: 's1' })
  })

  it('tracks projects independently', async () => {
    const t = new BuildTracker()
    await t.tryStart('a', () => 's1')
    expect(await t.tryStart('b', () => 's2')).toEqual({ ok: true, sessionId: 's2' })
    t.release('s1')
    expect(t.isRunning('a')).toBe(false)
    expect(t.isRunning('b')).toBe(true)
  })

  it('release is idempotent and ignores unknown or stale session ids', async () => {
    const t = new BuildTracker()
    await t.tryStart('a', () => 's1')
    t.release('s1')
    t.release('s1')
    t.release('unknown')
    await t.tryStart('a', () => 's2')
    t.release('s1') // stale id must not free the newer build
    expect(t.isRunning('a')).toBe(true)
  })

  it('clear leaves no stale state', async () => {
    const t = new BuildTracker()
    await t.tryStart('a', () => 's1')
    await t.tryStart('b', () => 's2')
    t.clear()
    expect(t.isRunning('a')).toBe(false)
    expect(t.isRunning('b')).toBe(false)
    expect(await t.tryStart('a', () => 's3')).toEqual({ ok: true, sessionId: 's3' })
  })
})
