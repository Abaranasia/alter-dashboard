import { describe, expect, it } from 'vitest'
import { findLatestVst3, resolveVst3ForValidation } from '../src/core/vst3Build'
import { isInside } from '../src/main/buildCommand'
import { fakeFs } from './fakeFs'

const P = 'H:/proj/Millenia'
/** Projucer/VS layout: a single .vst3 file. */
const VS = (cfg: string, file = 'Millenia.vst3') => `${P}/Builds/VisualStudio2026/x64/${cfg}/VST3/${file}`
/** CMake/JUCE layout: a .vst3 bundle directory. */
const CM = (dir: string, cfg: string, inner = 'Contents/x86_64-win/Ethernauta.vst3') =>
  `${P}/${dir}/Source/plugin/EthernautaPlugin_artefacts/${cfg}/VST3/Ethernauta.vst3/${inner}`
const CM_BUNDLE = (dir: string, cfg: string) => `${P}/${dir}/Source/plugin/EthernautaPlugin_artefacts/${cfg}/VST3/Ethernauta.vst3`

describe('findLatestVst3', () => {
  it('finds a Projucer/VS single-file .vst3 and ignores sidecar files', async () => {
    const files = { [VS('Release')]: 'x', [VS('Release', 'Millenia.pdb')]: 'x', [VS('Release', 'Millenia.exp')]: 'x' }
    const r = await findLatestVst3(P, fakeFs(files, { mtimes: { [VS('Release')]: Date.UTC(2026, 11, 5, 19, 15) } }))
    expect(r).toEqual({ ok: true, present: true, pluginPath: VS('Release'), builtAt: '2026-12-05T19:15:00.000Z', config: 'Release' })
  })

  it('finds a cmake bundle directory and returns the bundle path, not the inner binary', async () => {
    const f = CM('build', 'Release')
    const r = await findLatestVst3(P, fakeFs({ [f]: 'x' }))
    expect(r).toMatchObject({ ok: true, present: true, pluginPath: CM_BUNDLE('build', 'Release'), config: 'Release' })
  })

  it('newest mtime wins across configs and layouts', async () => {
    const a = VS('Release')
    const b = VS('Debug')
    const r = await findLatestVst3(P, fakeFs({ [a]: 'x', [b]: 'x' }, { mtimes: { [a]: 100, [b]: 300 } }))
    expect(r).toMatchObject({ present: true, pluginPath: b, config: 'Debug' })
  })

  it('ignores non-.vst3 files in the VST3 folder and files outside it', async () => {
    const files = { [VS('Release', 'Millenia.dll')]: 'x', [`${P}/Builds/VisualStudio2026/x64/Release/Standalone Plugin/Millenia.vst3`]: 'x' }
    expect(await findLatestVst3(P, fakeFs(files))).toEqual({ ok: true, present: false })
  })

  it('never follows or reports symlinked .vst3 entries or directories', async () => {
    const link = VS('Release', 'Evil.vst3')
    const r = await findLatestVst3(P, fakeFs({ [link]: 'x' }, { links: { [link]: 'C:/elsewhere/Evil.vst3' } }))
    expect(r).toEqual({ ok: true, present: false })
    const linkedRoot = `${P}/Builds`
    const r2 = await findLatestVst3(P, fakeFs({ [VS('Release')]: 'x' }, { links: { [linkedRoot]: 'C:/elsewhere' } }))
    expect(r2).toEqual({ ok: true, present: false })
  })

  it('reports not present when there is no build folder, and never throws on fs failure', async () => {
    expect(await findLatestVst3(P, fakeFs({ [`${P}/src/a.cpp`]: 'x' }))).toEqual({ ok: true, present: false })
    const fs = fakeFs({})
    fs.listDir = async () => {
      throw new Error('boom')
    }
    expect(await findLatestVst3(P, fs)).toEqual({ ok: true, present: false })
  })
})

describe('resolveVst3ForValidation', () => {
  const deps = (fs: ReturnType<typeof fakeFs>) => ({ fs, isInside: (r: string, t: string) => isInside(r, t) })

  it('returns the newest plugin path when it passes the pre-spawn checks', async () => {
    const r = await resolveVst3ForValidation(P, deps(fakeFs({ [VS('Release')]: 'x' })))
    expect(r).toEqual({ ok: true, pluginPath: VS('Release') })
  })

  it('refuses with a clear error when nothing is built', async () => {
    const r = await resolveVst3ForValidation(P, deps(fakeFs({ [`${P}/readme.md`]: 'x' })))
    expect(r).toEqual({ ok: false, error: 'No built .vst3 found in the project' })
  })

  it('refuses when the plugin resolves outside the project', async () => {
    const f = VS('Release')
    const fs = fakeFs({ [f]: 'x' })
    fs.realpath = async (p) => (p === f ? 'C:/elsewhere/Millenia.vst3' : p)
    const r = await resolveVst3ForValidation(P, deps(fs))
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toMatch(/outside the project/)
  })

  it('refuses when the plugin changed between discovery and validation', async () => {
    const f = VS('Release')
    const fs = fakeFs({ [f]: 'x' }, { mtimes: { [f]: 1 } })
    let calls = 0
    const lstat = fs.lstat
    fs.lstat = async (p) => {
      const st = await lstat(p)
      return st && p === f && ++calls > 1 ? { ...st, mtimeMs: 2 } : st
    }
    const r = await resolveVst3ForValidation(P, deps(fs))
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toMatch(/changed/)
  })

  it('refuses when the plugin vanished or became a link', async () => {
    const f = VS('Release')
    const fs = fakeFs({ [f]: 'x' })
    const lstat = fs.lstat
    let calls = 0
    fs.lstat = async (p) => {
      const st = await lstat(p)
      return st && p === f && ++calls > 1 ? { ...st, isSymbolicLink: true } : st
    }
    const r = await resolveVst3ForValidation(P, deps(fs))
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toMatch(/link/)
  })
})
