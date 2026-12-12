import { describe, expect, it } from 'vitest'
import { singleFlight } from '../src/core/singleFlight'

describe('singleFlight', () => {
  it('shares one run between overlapping calls', async () => {
    let runs = 0
    let release!: (v: string) => void
    const run = singleFlight(() => {
      runs++
      return new Promise<string>((resolve) => (release = resolve))
    })
    const a = run()
    const b = run()
    release('done')
    expect(await a).toBe('done')
    expect(await b).toBe('done')
    expect(runs).toBe(1)
  })

  it('starts a fresh run once the previous one has settled', async () => {
    let runs = 0
    const run = singleFlight(async () => ++runs)
    expect(await run()).toBe(1)
    expect(await run()).toBe(2)
  })

  it('lets the next call run again after a rejection', async () => {
    let runs = 0
    const run = singleFlight(async () => {
      runs++
      if (runs === 1) throw new Error('boom')
      return 'ok'
    })
    await expect(run()).rejects.toThrow('boom')
    expect(await run()).toBe('ok')
  })
})
