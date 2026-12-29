import { afterEach, describe, expect, it, vi } from 'vitest'
import { createQuitGate } from '../src/main/quitGate'

function setup(flush: () => Promise<void>, hasWork = true) {
  const quit = vi.fn()
  const preventDefault = vi.fn()
  const gate = createQuitGate({ hasWork: () => hasWork, flush, quit, timeoutMs: 1000 })
  return { fire: () => gate({ preventDefault }), quit, preventDefault }
}

afterEach(() => vi.useRealTimers())

describe('createQuitGate', () => {
  it('lets quit through when there is nothing to finish', () => {
    const t = setup(async () => undefined, false)
    t.fire()
    expect(t.preventDefault).not.toHaveBeenCalled()
  })

  it('holds quit until the work is done, then quits and lets that one through', async () => {
    vi.useFakeTimers()
    let done = (): void => undefined
    const t = setup(() => new Promise<void>((r) => (done = r)))
    t.fire()
    t.fire()
    await vi.advanceTimersByTimeAsync(0)
    expect(t.preventDefault).toHaveBeenCalledTimes(2)
    expect(t.quit).not.toHaveBeenCalled()
    done()
    await vi.advanceTimersByTimeAsync(0)
    expect(t.quit).toHaveBeenCalledTimes(1)
    t.fire()
    expect(t.preventDefault).toHaveBeenCalledTimes(2)
  })

  it('still quits when the work fails', async () => {
    const t = setup(async () => Promise.reject(new Error('boom')))
    t.fire()
    await vi.waitFor(() => expect(t.quit).toHaveBeenCalledTimes(1))
  })

  it('quits after the timeout when the work hangs', async () => {
    vi.useFakeTimers()
    const t = setup(() => new Promise<void>(() => undefined))
    t.fire()
    await vi.advanceTimersByTimeAsync(1000)
    expect(t.quit).toHaveBeenCalledTimes(1)
  })
})
