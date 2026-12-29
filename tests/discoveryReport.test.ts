import { describe, expect, it } from 'vitest'
import { createDiscoveryReport } from '../src/core/discoveryReport'
import type { PersistResult } from '../src/core/discoverProjects'

const verb = { id: 'verb', name: 'Verb' }

function scripted(...results: PersistResult[]) {
  let runs = 0
  const report = createDiscoveryReport(async () => results[runs++] ?? { ok: true, added: [] })
  return { ...report, runs: () => runs }
}

describe('createDiscoveryReport', () => {
  it('still reports to the renderer what an earlier main-only run added, once', async () => {
    const d = scripted({ ok: true, added: [verb] })
    await d.discover()
    expect(await d.report()).toEqual({ ok: true, added: [verb] })
    expect(await d.report()).toEqual({ ok: true, added: [] })
  })

  it('shares one run between overlapping callers', async () => {
    const d = scripted({ ok: true, added: [verb] })
    const [, first, second] = await Promise.all([d.discover(), d.report(), d.report()])
    expect(d.runs()).toBe(1)
    expect(first).toEqual({ ok: true, added: [verb] })
    expect(second).toEqual(first)
  })

  it('passes failures through and keeps unreported projects for later', async () => {
    const d = scripted({ ok: true, added: [verb] }, { ok: false, error: 'boom' })
    await d.discover()
    expect(await d.report()).toEqual({ ok: false, error: 'boom' })
    expect(await d.report()).toEqual({ ok: true, added: [verb] })
  })
})
