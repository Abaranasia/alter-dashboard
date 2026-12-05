import { describe, expect, it } from 'vitest'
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
