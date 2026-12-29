import { describe, expect, it } from 'vitest'
import { discoverAndPersist, discoverProjects, listUntrackedBuildable, slugify, type ManifestIo } from '../src/core/discoverProjects'
import { parseManifest, type Manifest } from '../src/core/manifest'
import { fakeFs } from './fakeFs'

const ROOT = 'H:/Plugins'
const MANIFEST = `# my comment
root: H:/Plugins
projects:
  # first project
  - id: berlin
    name: Berlin
    path: H:/Plugins/Berlin   # inline comment
    stage: alpha
    formats: [VST3, Standalone]
    buildSystem: jucer
`

const files = (extra: Record<string, string> = {}): Record<string, string> => ({
  'H:/Plugins/Berlin/Berlin.jucer': '',
  ...extra
})

const ids = (text: string): string[] => {
  const r = parseManifest(text)
  if (!r.ok) throw new Error(r.error)
  return r.manifest.projects.map((p) => p.id)
}

describe('slugify', () => {
  it('lowercases and collapses non-alphanumeric runs', () => {
    expect(slugify('My Cool_Plugin!!')).toBe('my-cool-plugin')
    expect(slugify('--Abc--')).toBe('abc')
    expect(slugify('***')).toBe('')
  })
})

describe('listUntrackedBuildable', () => {
  const manifest = (): Manifest => {
    const r = parseManifest(MANIFEST)
    if (!r.ok) throw new Error(r.error)
    return r.manifest
  }

  it('returns untracked buildable folders only, including unreadable ones', async () => {
    const fs = fakeFs(
      files({
        'H:/Plugins/Alpha/CMakeLists.txt': '',
        'H:/Plugins/Empty/readme.md': '',
        'H:/Plugins/Locked/readme.md': ''
      }),
      { failList: ['H:/Plugins/Locked'] }
    )
    expect(await listUntrackedBuildable(manifest(), fs)).toEqual(['H:/Plugins/Alpha', 'H:/Plugins/Locked'])
  })

  it('rejects when the plugins folder cannot be listed', async () => {
    await expect(listUntrackedBuildable(manifest(), fakeFs(files(), { failList: [ROOT] }))).rejects.toThrow('EACCES')
  })
})

describe('discoverProjects', () => {
  it('adds folders with a .jucer, CMakeLists.txt, or both, with the right buildSystem', async () => {
    const fs = fakeFs(
      files({
        'H:/Plugins/Alpha/Alpha.jucer': '',
        'H:/Plugins/Beta/CMakeLists.txt': '',
        'H:/Plugins/Gamma/Gamma.jucer': '',
        'H:/Plugins/Gamma/CMakeLists.txt': '',
        'H:/Plugins/Empty/readme.md': ''
      })
    )
    const r = await discoverProjects(MANIFEST, fs)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.added).toEqual([
      { id: 'alpha', name: 'Alpha' },
      { id: 'beta', name: 'Beta' },
      { id: 'gamma', name: 'Gamma' }
    ])
    const parsed = parseManifest(r.text)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    const byId = Object.fromEntries(parsed.manifest.projects.map((p) => [p.id, p]))
    expect(byId['alpha']).toEqual({
      id: 'alpha', name: 'Alpha', path: 'H:/Plugins/Alpha', stage: 'idea', formats: ['VST3'], buildSystem: 'jucer'
    })
    expect(byId['beta']?.buildSystem).toBe('cmake')
    expect(byId['gamma']?.buildSystem).toBe('both')
    expect(byId['alpha']?.build).toBeUndefined()
  })

  it('ignores hidden, node_modules, symlinks and plain files', async () => {
    const fs = fakeFs(
      files({
        'H:/Plugins/.hidden/CMakeLists.txt': '',
        'H:/Plugins/node_modules/CMakeLists.txt': '',
        'H:/Plugins/Linked/CMakeLists.txt': '',
        'H:/Plugins/loose.jucer': '',
        'H:/Plugins/CMakeLists.txt': ''
      }),
      { links: { 'H:/Plugins/Linked': 'D:/elsewhere' } }
    )
    const r = await discoverProjects(MANIFEST, fs)
    expect(r).toEqual({ ok: true, text: MANIFEST, added: [] })
  })

  it('does not recurse into subfolders', async () => {
    const fs = fakeFs(files({ 'H:/Plugins/Group/Inner/CMakeLists.txt': '' }))
    const r = await discoverProjects(MANIFEST, fs)
    expect(r.ok && r.added).toEqual([])
  })

  it('skips already tracked paths, case-insensitively and across separator styles', async () => {
    const manifest = MANIFEST.replace('H:/Plugins/Berlin   # inline comment', 'h:\\plugins\\BERLIN\\')
    const fs = fakeFs(files())
    const r = await discoverProjects(manifest, fs)
    expect(r).toEqual({ ok: true, text: manifest, added: [] })
  })

  it('slugifies names and suffixes on id collisions', async () => {
    const fs = fakeFs({
      'H:/Plugins/Berlin/Berlin.jucer': '',
      'H:/Plugins/BERLIN 2/a.jucer': '',
      'H:/Plugins/berlin!/a.jucer': '',
      'H:/Plugins/Berlin_/a.jucer': '',
      'H:/Plugins/***/a.jucer': ''
    })
    // The tracked "Berlin" path is skipped; the rest all slug to "berlin" or "berlin-2".
    const r = await discoverProjects(MANIFEST, fs)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.added.map((a) => a.id).sort()).toEqual(['berlin-2', 'berlin-3', 'berlin-4'])
    expect(new Set(ids(r.text)).size).toBe(4)
  })

  it('suffixes -2 when the id of an existing project collides', async () => {
    const fs = fakeFs(files({ 'H:/Plugins/berlin!/a.jucer': '' }))
    const r = await discoverProjects(MANIFEST, fs)
    expect(r.ok && r.added).toEqual([{ id: 'berlin-2', name: 'berlin!' }])
  })

  it('preserves comments and existing formatting', async () => {
    const fs = fakeFs(files({ 'H:/Plugins/New/CMakeLists.txt': '' }))
    const r = await discoverProjects(MANIFEST, fs)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.text.startsWith(MANIFEST.trimEnd())).toBe(true)
    expect(r.text).toContain('# my comment')
    expect(r.text).toContain('# first project')
    expect(r.text).toContain('path: H:/Plugins/Berlin   # inline comment')
    expect(r.text).toContain('formats: [VST3, Standalone]')
  })

  it('writes nothing and reports the error when the manifest is invalid', async () => {
    const r = await discoverProjects('projects: nope\n', fakeFs(files()))
    expect(r.ok).toBe(false)
  })

  it('is a silent no-op when the plugins root cannot be resolved', async () => {
    const r = await discoverProjects('projects: []\n', fakeFs(files()))
    expect(r).toEqual({ ok: true, text: 'projects: []\n', added: [] })
  })

  it('is a silent no-op when the root cannot be listed', async () => {
    const r = await discoverProjects(MANIFEST, fakeFs({}))
    expect(r).toEqual({ ok: true, text: MANIFEST, added: [] })
  })

  it('is idempotent: a second run adds nothing', async () => {
    const fs = fakeFs(files({ 'H:/Plugins/New/CMakeLists.txt': '', 'H:/Plugins/Other/a.jucer': '' }))
    const first = await discoverProjects(MANIFEST, fs)
    expect(first.ok && first.added.length).toBe(2)
    if (!first.ok) return
    const second = await discoverProjects(first.text, fs)
    expect(second).toEqual({ ok: true, text: first.text, added: [] })
  })

  describe('CRLF manifests', () => {
    const CRLF = MANIFEST.replace(/\n/g, '\r\n')
    const countBareLf = (text: string): number => text.replace(/\r\n/g, '').split('\n').length - 1

    it('keeps CRLF everywhere when splicing into a block list, original bytes untouched', async () => {
      const r = await discoverProjects(CRLF, fakeFs(files({ 'H:/Plugins/New/CMakeLists.txt': '' })))
      expect(r.ok).toBe(true)
      if (!r.ok) return
      expect(r.text.startsWith(CRLF)).toBe(true)
      expect(r.text.length).toBeGreaterThan(CRLF.length)
      expect(countBareLf(r.text)).toBe(0)
      expect(ids(r.text)).toEqual(['berlin', 'new'])
    })

    it('adds the missing separator as CRLF when the last line has no trailing newline', async () => {
      const noTrailing = CRLF.replace(/\r\n$/, '')
      const r = await discoverProjects(noTrailing, fakeFs(files({ 'H:/Plugins/New/CMakeLists.txt': '' })))
      expect(r.ok).toBe(true)
      if (!r.ok) return
      expect(countBareLf(r.text)).toBe(0)
      expect(ids(r.text)).toEqual(['berlin', 'new'])
    })

    it('keeps CRLF on the Document API fallback path too', async () => {
      const manifest = 'root: /home/u/plugins\r\nprojects: []\r\n'
      const r = await discoverProjects(manifest, fakeFs({ '/home/u/plugins/Foo/CMakeLists.txt': '' }))
      expect(r.ok).toBe(true)
      if (!r.ok) return
      expect(countBareLf(r.text)).toBe(0)
      expect(r.text).toContain('\r\n')
    })

    it('leaves LF manifests as LF', async () => {
      const r = await discoverProjects(MANIFEST, fakeFs(files({ 'H:/Plugins/New/CMakeLists.txt': '' })))
      expect(r.ok && r.text.includes('\r')).toBe(false)
    })
  })

  it('works with posix roots', async () => {
    const manifest = `root: /home/u/plugins\nprojects: []\n`
    const fs = fakeFs({ '/home/u/plugins/Foo/CMakeLists.txt': '' })
    const r = await discoverProjects(manifest, fs)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const parsed = parseManifest(r.text)
    expect(parsed.ok && parsed.manifest.projects[0]?.path).toBe('/home/u/plugins/Foo')
  })
})

describe('discoverAndPersist', () => {
  const io = (initial: string, onRead?: (n: number) => string | void) => {
    let text = initial
    let reads = 0
    const writes: string[] = []
    const port: ManifestIo = {
      read: async () => {
        reads++
        const changed = onRead?.(reads)
        if (typeof changed === 'string') text = changed
        return text
      },
      write: async (t) => {
        writes.push(t)
        text = t
      }
    }
    return { port, writes, get text() { return text } }
  }

  it('writes the new manifest and reports what was added', async () => {
    const h = io(MANIFEST)
    const r = await discoverAndPersist({ fs: fakeFs(files({ 'H:/Plugins/New/CMakeLists.txt': '' })), manifest: h.port })
    expect(r).toEqual({ ok: true, added: [{ id: 'new', name: 'New' }] })
    expect(h.writes).toHaveLength(1)
    expect(ids(h.text)).toEqual(['berlin', 'new'])
  })

  it('does not write when nothing is new', async () => {
    const h = io(MANIFEST)
    const r = await discoverAndPersist({ fs: fakeFs(files()), manifest: h.port })
    expect(r).toEqual({ ok: true, added: [] })
    expect(h.writes).toHaveLength(0)
  })

  it('re-reads before writing and keeps a manual edit made in between', async () => {
    const edited = MANIFEST + '  - id: manual\n    name: Manual\n    path: H:/Plugins/Manual\n    stage: idea\n    formats: [VST3]\n    buildSystem: cmake\n'
    const h = io(MANIFEST, (n) => (n === 2 ? edited : undefined))
    const fs = fakeFs(files({ 'H:/Plugins/New/CMakeLists.txt': '', 'H:/Plugins/Manual/CMakeLists.txt': '' }))
    const r = await discoverAndPersist({ fs, manifest: h.port })
    expect(r).toEqual({ ok: true, added: [{ id: 'new', name: 'New' }] })
    expect(h.writes).toHaveLength(1)
    expect(ids(h.text)).toEqual(['berlin', 'manual', 'new'])
  })

  it('does not write when the fresh manifest is invalid', async () => {
    const h = io(MANIFEST, (n) => (n === 2 ? 'projects: nope\n' : undefined))
    const r = await discoverAndPersist({ fs: fakeFs(files({ 'H:/Plugins/New/CMakeLists.txt': '' })), manifest: h.port })
    expect(r.ok).toBe(false)
    expect(h.writes).toHaveLength(0)
  })

  it('reports a read or write failure instead of throwing', async () => {
    const bad: ManifestIo = { read: async () => { throw new Error('boom') }, write: async () => {} }
    const r = await discoverAndPersist({ fs: fakeFs(files()), manifest: bad })
    expect(r.ok).toBe(false)
    const failW: ManifestIo = { read: async () => MANIFEST, write: async () => { throw new Error('disk full') } }
    const r2 = await discoverAndPersist({ fs: fakeFs(files({ 'H:/Plugins/New/CMakeLists.txt': '' })), manifest: failW })
    expect(r2.ok).toBe(false)
  })
})
