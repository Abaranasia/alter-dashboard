import { posix, win32 } from 'node:path'
import { describe, expect, it } from 'vitest'
import { BUILD_ENV, CMAKE_SCRIPT, MSBUILD_SCRIPT, buildBuildPlan, checkBuildTarget, isInside } from '../src/main/buildCommand'
import { BUILD_MARKERS } from '../src/main/buildCompletion'
import { encodePowerShell } from '../src/main/terminalCommand'

const evil = 'a b"c\';$(calc)`x'

describe('buildBuildPlan', () => {
  it('msbuild: fixed script chosen by tool, values only in env', () => {
    const plan = buildBuildPlan({ tool: 'msbuild', file: `S ${evil}.sln`, config: `C${evil}`, target: `T${evil}` }, { PATH: 'x' })
    expect(plan.file).toBe('powershell.exe')
    expect(plan.args).toEqual(['-NoLogo', '-NoExit', '-EncodedCommand', encodePowerShell(MSBUILD_SCRIPT)])
    expect(plan.env).toMatchObject({
      PATH: 'x',
      [BUILD_ENV.file]: `S ${evil}.sln`,
      [BUILD_ENV.config]: `C${evil}`,
      [BUILD_ENV.target]: `T${evil}`
    })
  })

  it('cmake: uses the cmake script and omits the target var when absent', () => {
    const plan = buildBuildPlan({ tool: 'cmake', file: 'build', config: 'Release' }, { PATH: 'x', [BUILD_ENV.target]: 'stale' })
    expect(plan.args).toContain(encodePowerShell(CMAKE_SCRIPT))
    expect(plan.env[BUILD_ENV.target]).toBeUndefined()
    expect(plan.env[BUILD_ENV.file]).toBe('build')
    expect(plan.env[BUILD_ENV.config]).toBe('Release')
  })

  it.each([
    ['msbuild', MSBUILD_SCRIPT],
    ['cmake', CMAKE_SCRIPT]
  ] as const)('%s script is static and never contains manifest values', (tool, script) => {
    const plan = buildBuildPlan({ tool, file: evil, config: 'Release', target: evil }, {})
    const decoded = Buffer.from(plan.args[3]!, 'base64').toString('utf16le')
    expect(decoded).toBe(script)
    for (const frag of ['calc', 'a b', evil]) {
      expect(script).not.toContain(frag)
      expect(plan.args.join(' ')).not.toContain(frag)
    }
  })

  it('scripts read values from env, report the outcome and keep the shell open', () => {
    for (const s of [MSBUILD_SCRIPT, CMAKE_SCRIPT]) {
      expect(s).toContain('$env:ALTER_BUILD_FILE')
      expect(s).toContain('$env:ALTER_BUILD_CONFIG')
      expect(s).toContain('$env:ALTER_BUILD_TARGET')
      expect(s).toMatch(/BUILD SUCCEEDED/)
      expect(s).toMatch(/BUILD FAILED/)
    }
    expect(MSBUILD_SCRIPT).toContain('vswhere.exe')
    expect(MSBUILD_SCRIPT).toContain('Microsoft.Component.MSBuild')
    expect(MSBUILD_SCRIPT).toContain('/p:Platform=x64')
    expect(MSBUILD_SCRIPT).toMatch(/not found/i)
    expect(CMAKE_SCRIPT).toContain('--build')
    expect(CMAKE_SCRIPT).toContain('--config')
    expect(CMAKE_SCRIPT).toContain('--target')
  })
})

describe('build markers', () => {
  it.each([
    ['msbuild', MSBUILD_SCRIPT],
    ['cmake', CMAKE_SCRIPT]
  ] as const)('%s script prints exactly BUILD_MARKERS', (_tool, script) => {
    expect(script).toContain(`Write-Host '${BUILD_MARKERS.succeeded}'`)
    expect(script).toContain(`Write-Host '${BUILD_MARKERS.failed}'`)
  })
})

describe('isInside', () => {
  it('accepts the root itself and descendants (win32)', () => {
    expect(isInside('C:\\p\\Proj', 'C:\\p\\Proj', win32)).toBe(true)
    expect(isInside('C:\\p\\Proj', 'C:\\p\\Proj\\Builds\\a.sln', win32)).toBe(true)
    expect(isInside('C:\\p\\Proj', 'c:\\P\\proj\\x', win32)).toBe(true)
  })
  it('rejects siblings, prefixes, parents and other drives (win32)', () => {
    expect(isInside('C:\\p\\Proj', 'C:\\p\\Proj2\\a', win32)).toBe(false)
    expect(isInside('C:\\p\\Proj', 'C:\\p\\a', win32)).toBe(false)
    expect(isInside('C:\\p\\Proj', 'C:\\p', win32)).toBe(false)
    expect(isInside('C:\\p\\Proj', 'D:\\p\\Proj\\a', win32)).toBe(false)
    expect(isInside('C:\\p\\Proj', 'C:\\p\\Proj\\..\\x', win32)).toBe(false)
  })
  it('works for posix paths too', () => {
    expect(isInside('/p/a', '/p/a/b', posix)).toBe(true)
    expect(isInside('/p/a', '/p/ab', posix)).toBe(false)
  })
})

describe('checkBuildTarget', () => {
  const root = 'C:\\p\\Proj'
  const deps = (real: Record<string, string> = {}, missing: string[] = []) => ({
    path: win32,
    exists: async (p: string) => !missing.includes(p),
    realpath: async (p: string) => real[p] ?? p
  })

  it('accepts an existing file inside the root', async () => {
    expect(await checkBuildTarget(root, 'Builds/a.sln', deps())).toEqual({ ok: true })
  })
  it('rejects a lexical escape', async () => {
    const r = await checkBuildTarget(root, '../x', deps())
    expect(r.ok).toBe(false)
  })
  it('rejects a missing file with a path-free message', async () => {
    const r = await checkBuildTarget(root, 'Builds/a.sln', deps({}, ['C:\\p\\Proj\\Builds\\a.sln']))
    expect(r).toEqual({ ok: false, error: 'Build file not found in the project: Builds/a.sln' })
  })
  it('rejects a symlink/junction that resolves outside the root', async () => {
    const r = await checkBuildTarget(root, 'link/a.sln', deps({ 'C:\\p\\Proj\\link\\a.sln': 'D:\\other\\a.sln' }))
    expect(r.ok).toBe(false)
  })
})
