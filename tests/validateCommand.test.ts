import { describe, expect, it } from 'vitest'
import { VALIDATE_ENV, VALIDATE_SCRIPT, buildValidatePlan } from '../src/main/validateCommand'
import { VALIDATE_MARKERS } from '../src/main/buildCompletion'
import { encodePowerShell } from '../src/main/terminalCommand'

const evil = 'a b"c\';$(calc)`x'

describe('buildValidatePlan', () => {
  it('uses the fixed script and passes values only through env vars', () => {
    const plan = buildValidatePlan(`H:\\p\\${evil}.vst3`, `C:\\tools\\${evil}\\pluginval.exe`, { PATH: 'x' })
    expect(plan.file).toBe('powershell.exe')
    expect(plan.args).toEqual(['-NoLogo', '-NoExit', '-EncodedCommand', encodePowerShell(VALIDATE_SCRIPT)])
    expect(plan.env).toMatchObject({
      PATH: 'x',
      [VALIDATE_ENV.target]: `H:\\p\\${evil}.vst3`,
      [VALIDATE_ENV.pluginval]: `C:\\tools\\${evil}\\pluginval.exe`
    })
  })

  it('always sets the resolved pluginval path and overrides stale managed vars', () => {
    const plan = buildValidatePlan('H:\p\X.vst3', 'C:\pv\pluginval.exe', {
      [VALIDATE_ENV.pluginval]: 'stale',
      [VALIDATE_ENV.target]: 'stale'
    })
    expect(plan.env[VALIDATE_ENV.pluginval]).toBe('C:\pv\pluginval.exe')
    expect(plan.env[VALIDATE_ENV.target]).toBe('H:\p\X.vst3')
  })

  it('script no longer resolves pluginval itself: no PATH lookup, defensive FAILED path if the file vanished', () => {
    expect(VALIDATE_SCRIPT).not.toContain('Get-Command')
    expect(VALIDATE_SCRIPT).toContain('Test-Path -LiteralPath $exe -PathType Leaf')
    expect(VALIDATE_SCRIPT).toContain('throw')
  })

  it('script is static: never contains caller values and uses an args array', () => {
    const plan = buildValidatePlan(evil, evil, {})
    const decoded = Buffer.from(plan.args[3]!, 'base64').toString('utf16le')
    expect(decoded).toBe(VALIDATE_SCRIPT)
    expect(plan.args.join(' ')).not.toContain('calc')
    expect(VALIDATE_SCRIPT).not.toContain('calc')
    expect(VALIDATE_SCRIPT).toContain('--validate')
    expect(VALIDATE_SCRIPT).toContain('--strictness-level')
  })

  it('script ends with the validation markers, derived from the exit code', () => {
    expect(VALIDATE_SCRIPT).toContain(VALIDATE_MARKERS.succeeded)
    expect(VALIDATE_SCRIPT).toContain(VALIDATE_MARKERS.failed)
    expect(VALIDATE_SCRIPT).toContain('$LASTEXITCODE -eq 0')
  })
})
