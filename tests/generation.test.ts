import { describe, expect, it } from 'vitest'
import { createGeneration } from '../src/shared/generation'

describe('createGeneration', () => {
  it('only the latest token is current', () => {
    const g = createGeneration()
    const a = g.next()
    expect(g.isCurrent(a)).toBe(true)
    const b = g.next()
    expect(g.isCurrent(a)).toBe(false)
    expect(g.isCurrent(b)).toBe(true)
  })

  it('peek reads the current value without advancing', () => {
    const g = createGeneration()
    const a = g.next()
    expect(g.peek()).toBe(a)
    expect(g.isCurrent(g.peek())).toBe(true)
    expect(g.peek()).toBe(a)
  })
})
