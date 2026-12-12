import { describe, expect, it } from 'vitest'
import { createRenameGuard, normalizeTabTitle, terminalStore } from '../src/renderer/src/terminalStore'

describe('normalizeTabTitle', () => {
  it('trims surrounding whitespace', () => {
    expect(normalizeTabTitle('  Berlin synth  ')).toBe('Berlin synth')
  })
  it('rejects empty or blank titles', () => {
    expect(normalizeTabTitle('')).toBeNull()
    expect(normalizeTabTitle('   ')).toBeNull()
  })
  it('caps the length', () => {
    expect(normalizeTabTitle('x'.repeat(200))).toHaveLength(60)
  })
})

describe('terminalStore.rename', () => {
  it('changes the title of an existing session and notifies subscribers', () => {
    terminalStore.add({ id: 'rn1', projectId: null, title: 'old', kind: 'root' })
    let calls = 0
    const off = terminalStore.subscribe(() => calls++)
    terminalStore.rename('rn1', ' new name ')
    off()
    expect(terminalStore.get('rn1')?.title).toBe('new name')
    expect(calls).toBe(1)
    terminalStore.remove('rn1')
  })
  it('keeps the old title when the new one is blank', () => {
    terminalStore.add({ id: 'rn2', projectId: null, title: 'keep', kind: 'root' })
    terminalStore.rename('rn2', '   ')
    expect(terminalStore.get('rn2')?.title).toBe('keep')
    terminalStore.remove('rn2')
  })
  it('ignores unknown session ids', () => {
    expect(() => terminalStore.rename('missing', 'x')).not.toThrow()
  })
})

describe('createRenameGuard', () => {
  it('commits the value once', () => {
    const seen: string[] = []
    const g = createRenameGuard((v) => seen.push(v))
    g.commit('a')
    g.commit('b')
    expect(seen).toEqual(['a'])
  })
  it('ignores a blur commit that follows a cancel', () => {
    const seen: string[] = []
    const g = createRenameGuard((v) => seen.push(v))
    g.cancel()
    g.commit('typed')
    expect(seen).toEqual([])
  })
  it('ignores a cancel that follows a commit', () => {
    const seen: string[] = []
    const g = createRenameGuard((v) => seen.push(v))
    g.commit('a')
    g.cancel()
    expect(seen).toEqual(['a'])
  })
})
