import { describe, expect, it } from 'vitest'
import { toStandaloneBuildResult } from '../src/shared/ipc'

describe('toStandaloneBuildResult', () => {
  it('drops the exe path from present results', () => {
    const r = toStandaloneBuildResult({ ok: true, present: true, exePath: 'C:/x.exe', builtAt: 't', config: 'Release' })
    expect(r).toEqual({ ok: true, present: true, builtAt: 't', config: 'Release' })
    expect('exePath' in r).toBe(false)
  })
  it('passes absent and error results through', () => {
    expect(toStandaloneBuildResult({ ok: true, present: false })).toEqual({ ok: true, present: false })
    expect(toStandaloneBuildResult({ ok: false, error: 'e' })).toEqual({ ok: false, error: 'e' })
  })
})
