import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { loadManifest, parseManifest } from '../src/core/manifest'

const valid = `
projects:
  - id: berlin
    name: Berlin
    path: H:\\Proyectos\\Juce\\Plugins\\Berlin
    stage: alpha
    formats: [VST3, Standalone]
    buildSystem: jucer
  - id: grains
    name: Grains
    path: H:\\Proyectos\\Juce\\Plugins\\Grains
    stage: beta
    formats: [VST3]
    buildSystem: both
`

describe('parseManifest', () => {
  it('parses a valid manifest', () => {
    const r = parseManifest(valid)
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(r.manifest.projects).toHaveLength(2)
      expect(r.manifest.projects[0]).toMatchObject({ id: 'berlin', stage: 'alpha', buildSystem: 'jucer' })
    }
  })

  it('rejects malformed YAML', () => {
    const r = parseManifest('projects: [unclosed')
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toMatch(/YAML/i)
  })

  it('rejects a missing projects key', () => {
    const r = parseManifest('foo: 1')
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toContain('projects')
  })

  it('rejects an unknown stage with the field path', () => {
    const r = parseManifest(valid.replace('stage: alpha', 'stage: nightly'))
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toContain('projects.0.stage')
  })

  it('rejects an unknown build system', () => {
    const r = parseManifest(valid.replace('buildSystem: jucer', 'buildSystem: make'))
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toContain('buildSystem')
  })

  it('rejects a relative path', () => {
    const r = parseManifest(valid.replace('H:\\Proyectos\\Juce\\Plugins\\Berlin', 'relative/dir'))
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toContain('absolute')
  })

  it('rejects duplicate ids', () => {
    const r = parseManifest(valid.replace('id: grains', 'id: berlin'))
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toContain('duplicate')
  })

  it('rejects a missing field', () => {
    const r = parseManifest(valid.replace('    name: Berlin\n', ''))
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toContain('projects.0.name')
  })

  it('rejects an empty formats array', () => {
    const r = parseManifest(valid.replace('[VST3, Standalone]', '[]'))
    expect(r.ok).toBe(false)
  })
})

describe('loadManifest', () => {
  it('reads through the injected reader', async () => {
    const r = await loadManifest('plugins.yaml', async () => valid)
    expect(r.ok).toBe(true)
  })

  it('reports read failures without throwing', async () => {
    const r = await loadManifest('plugins.yaml', async () => {
      throw new Error('ENOENT')
    })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toContain('ENOENT')
  })
})

describe('build block', () => {
  const withBuild = (block: string): string =>
    valid.replace('    buildSystem: jucer\n', `    buildSystem: jucer\n    build:\n${block}\n`)
  const buildOf = (block: string) => {
    const r = parseManifest(withBuild(block))
    return r.ok ? r.manifest.projects[0]!.build : r
  }

  it('keeps manifests without a build block valid', () => {
    const r = parseManifest(valid)
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.manifest.projects[0]!.build).toBeUndefined()
  })

  it('applies the Release default and keeps optional target', () => {
    expect(buildOf('      tool: msbuild\n      file: Builds/App.sln')).toEqual({
      tool: 'msbuild',
      file: 'Builds/App.sln',
      config: 'Release'
    })
    expect(buildOf('      tool: cmake\n      file: build\n      config: Debug\n      target: My_Plugin-1.0_Standalone')).toEqual({
      tool: 'cmake',
      file: 'build',
      config: 'Debug',
      target: 'My_Plugin-1.0_Standalone'
    })
  })

  it('normalises separators to forward slashes and drops "." segments', () => {
    expect(buildOf("      tool: msbuild\n      file: 'Builds\\\\VS2022\\\\.\\\\App.sln'")).toMatchObject({
      file: 'Builds/VS2022/App.sln'
    })
  })

  it.each([
    ['empty', "''"],
    ['absolute windows', "'C:\\\\x\\\\a.sln'"],
    ['drive-relative', "'C:a.sln'"],
    ['absolute posix', '/etc/a.sln'],
    ['leading backslash', "'\\\\a.sln'"],
    ['UNC', "'\\\\\\\\server\\\\share\\\\a.sln'"],
    ['parent segment', '../a.sln'],
    ['nested parent segment', "'a/../../a.sln'"],
    ['backslash parent', "'a\\\\..\\\\..\\\\a.sln'"],
    ['NUL', '"a\\0b"']
  ])('rejects file: %s', (_n, value) => {
    const r = parseManifest(withBuild(`      tool: msbuild\n      file: ${value}`))
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toContain('projects.0.build.file')
  })

  it.each([
    ['unknown tool', '      tool: make\n      file: a'],
    ['bad config', '      tool: cmake\n      file: a\n      config: "Rel ease;x"'],
    ['numeric config', '      tool: cmake\n      file: a\n      config: Release2'],
    ['bad target', '      tool: cmake\n      file: a\n      target: "a b"'],
    ['target with $', '      tool: cmake\n      file: a\n      target: "a$(x)"'],
    ['target leading dash', '      tool: cmake\n      file: a\n      target: -x'],
    ['unknown key', '      tool: cmake\n      file: a\n      extra: 1']
  ])('rejects %s', (_n, block) => {
    expect(parseManifest(withBuild(block)).ok).toBe(false)
  })
})

describe('validate block', () => {
  const withValidate = (block: string): string =>
    valid.replace('    buildSystem: jucer\n', `    buildSystem: jucer\n    validate:\n${block}\n`)
  const validateOf = (block: string) => {
    const r = parseManifest(withValidate(block))
    return r.ok ? r.manifest.projects[0]!.validate : r
  }

  it('is optional', () => {
    const r = parseManifest(valid)
    expect(r.ok && r.manifest.projects[0]!.validate).toBeUndefined()
  })

  it('accepts an absolute pluginval path (Windows or POSIX) or an empty block', () => {
    expect(validateOf("      pluginval: 'C:\\tools\\pluginval.exe'")).toEqual({ pluginval: 'C:\\tools\\pluginval.exe' })
    expect(validateOf('      pluginval: /usr/local/bin/pluginval')).toEqual({ pluginval: '/usr/local/bin/pluginval' })
    expect(validateOf('      {}')).toEqual({})
  })

  it.each([
    ['relative path', '      pluginval: tools/pluginval.exe'],
    ['bare command', '      pluginval: pluginval'],
    ['unknown key', '      pluginval: /bin/pv\n      strictness: 10']
  ])('rejects %s', (_n, block) => {
    expect(parseManifest(withValidate(block)).ok).toBe(false)
  })
})

describe('repository plugins.yaml', () => {
  it('is a valid manifest', () => {
    const r = parseManifest(readFileSync(new URL('../plugins.yaml', import.meta.url), 'utf8'))
    expect(r.ok).toBe(true)
  })
})
