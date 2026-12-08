import { describe, expect, it } from 'vitest'
import { parseManifest } from '../src/core/manifest'
import { resolvePluginsRoot } from '../src/core/pluginsRoot'

const project = (id: string, path: string) => ({
  id, name: id, path, stage: 'alpha' as const, formats: ['VST3'], buildSystem: 'jucer' as const
})

describe('resolvePluginsRoot', () => {
  it('prefers the explicit root', () => {
    const r = resolvePluginsRoot({ root: 'H:\\Juce\\Plugins', projects: [project('a', 'D:\\other\\a')] })
    expect(r).toEqual({ ok: true, root: 'H:\\Juce\\Plugins' })
  })

  it('falls back to the common parent of the project paths (win32)', () => {
    const r = resolvePluginsRoot({
      projects: [project('a', 'H:\\Proyectos\\Juce\\Plugins\\Berlin'), project('b', 'h:\\proyectos\\juce\\plugins\\Grains\\')]
    })
    expect(r).toEqual({ ok: true, root: 'H:\\Proyectos\\Juce\\Plugins' })
  })

  it('uses the parent folder when there is a single project', () => {
    const r = resolvePluginsRoot({ projects: [project('a', 'H:\\Juce\\Plugins\\Berlin')] })
    expect(r).toEqual({ ok: true, root: 'H:\\Juce\\Plugins' })
  })

  it('uses the shared parent of nested projects, not a project itself', () => {
    const r = resolvePluginsRoot({ projects: [project('a', 'H:\\P\\Berlin'), project('b', 'H:\\P\\Berlin\\sub')] })
    expect(r).toEqual({ ok: true, root: 'H:\\P' })
  })

  it('handles posix paths', () => {
    const r = resolvePluginsRoot({ projects: [project('a', '/home/u/plugins/a'), project('b', '/home/u/plugins/b')] })
    expect(r).toEqual({ ok: true, root: '/home/u/plugins' })
  })

  it('fails when projects share no parent (different drives)', () => {
    const r = resolvePluginsRoot({ projects: [project('a', 'H:\\x\\a'), project('b', 'D:\\y\\b')] })
    expect(r.ok).toBe(false)
  })

  it('fails when the only shared parent would be a drive or filesystem root', () => {
    expect(resolvePluginsRoot({ projects: [project('a', 'H:\\a'), project('b', 'H:\\b')] }).ok).toBe(false)
    expect(resolvePluginsRoot({ projects: [project('a', '/a'), project('b', '/b')] }).ok).toBe(false)
  })

  it('fails with no root and no projects', () => {
    const r = resolvePluginsRoot({ projects: [] })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toMatch(/root/)
  })
})

describe('manifest root field', () => {
  const base = 'projects: []\n'
  it('accepts an optional absolute root', () => {
    const r = parseManifest(`root: H:\\Juce\\Plugins\n${base}`)
    expect(r.ok && r.manifest.root).toBe('H:\\Juce\\Plugins')
  })
  it('allows it to be absent', () => {
    const r = parseManifest(base)
    expect(r.ok && r.manifest.root).toBeUndefined()
  })
  it('rejects a relative root', () => {
    expect(parseManifest(`root: plugins\n${base}`).ok).toBe(false)
  })
})
