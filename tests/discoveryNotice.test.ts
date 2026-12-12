import { describe, expect, it } from 'vitest'
import { applyDiscoveryNotice, discoveryMessage } from '../src/shared/discoveryNotice'

describe('discoveryMessage', () => {
  it('reports an error as is', () => {
    expect(discoveryMessage({ ok: false, error: 'boom' })).toBe('boom')
  })
  it('lists added projects with the right plural', () => {
    expect(discoveryMessage({ ok: true, added: [{ id: 'a', name: 'A' }] })).toBe('Added 1 new project: A')
    expect(
      discoveryMessage({
        ok: true,
        added: [
          { id: 'a', name: 'A' },
          { id: 'b', name: 'B' }
        ]
      })
    ).toBe('Added 2 new projects: A, B')
  })
  it('has no message when nothing was added', () => {
    expect(discoveryMessage({ ok: true, added: [] })).toBeNull()
  })
})

describe('applyDiscoveryNotice', () => {
  it('shows a new discovery message and remembers it', () => {
    expect(applyDiscoveryNotice('old unrelated', null, 'Added 1 new project: A')).toEqual({
      notice: 'Added 1 new project: A',
      shown: 'Added 1 new project: A'
    })
  })
  it('clears a stale discovery notice when a later refresh has nothing to report', () => {
    expect(applyDiscoveryNotice('Added 1 new project: A', 'Added 1 new project: A', null)).toEqual({
      notice: null,
      shown: null
    })
  })
  it('keeps an unrelated notice when nothing was added', () => {
    expect(applyDiscoveryNotice('Could not open folder', 'Added 1 new project: A', null)).toEqual({
      notice: 'Could not open folder',
      shown: null
    })
  })
  it('does nothing when there is no notice and nothing was added', () => {
    expect(applyDiscoveryNotice(null, null, null)).toEqual({ notice: null, shown: null })
  })
})
