import { describe, expect, it } from 'vitest'
import { describeBuildAge } from '../src/shared/buildAge'

const at = (y: number, m: number, d: number, h = 0, min = 0) => new Date(y, m - 1, d, h, min)

describe('describeBuildAge', () => {
  const now = at(2026, 12, 5, 21, 0)
  it('says today with the local time', () => {
    const r = describeBuildAge(at(2026, 12, 5, 19, 15).toISOString(), now)
    expect(r.relative).toBe('today 19:15')
  })
  it('says yesterday', () => {
    expect(describeBuildAge(at(2026, 12, 4, 23, 59).toISOString(), now).relative).toBe('yesterday 23:59')
  })
  it('counts calendar days for older builds', () => {
    expect(describeBuildAge(at(2026, 12, 2, 8, 0).toISOString(), now).relative).toBe('3 days ago')
  })
  it('clamps future dates to today', () => {
    expect(describeBuildAge(at(2026, 12, 6, 9, 5).toISOString(), now).relative).toBe('today 09:05')
  })
  it('falls back to the raw string for invalid dates', () => {
    expect(describeBuildAge('garbage', now)).toEqual({ absolute: 'garbage', relative: 'garbage' })
  })
})
