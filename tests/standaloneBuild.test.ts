import { describe, expect, it, vi } from 'vitest'
import { findLatestStandalone, launchLatestStandalone, type SpawnPort } from '../src/core/standaloneBuild'
import { fakeFs } from './fakeFs'

const P = 'H:/proj/Millenia'
const VS = (cfg: string, file = 'Millenia.exe') => `${P}/Builds/VisualStudio2026/x64/${cfg}/Standalone Plugin/${file}`
const CM = (dir: string, cfg: string, file = 'Ethernauta.exe') => `${P}/${dir}/Source/plugin/EthernautaPlugin_artefacts/${cfg}/Standalone/${file}`

describe('findLatestStandalone', () => {
  it('finds a jucer/VS standalone and ignores build junk', async () => {
    const files = {
      [VS('Release')]: 'x',
      [VS('Release', 'Millenia.pdb')]: 'x',
      [VS('Release', 'Millenia.obj')]: 'x',
      [VS('Release', 'Millenia.iobj')]: 'x',
      [VS('Release', 'Millenia.res')]: 'x'
    }
    const r = await findLatestStandalone(P, fakeFs(files, { mtimes: { [VS('Release')]: Date.UTC(2026, 11, 5, 19, 15) } }))
    expect(r).toEqual({
      ok: true,
      present: true,
      exePath: VS('Release'),
      builtAt: '2026-12-05T19:15:00.000Z',
      config: 'Release'
    })
  })

  it('finds a cmake artefacts standalone at nested depth', async () => {
    const f = CM('build-plugin-release', 'Release')
    const r = await findLatestStandalone(P, fakeFs({ [f]: 'x' }, { mtimes: { [f]: 1000 } }))
    expect(r).toMatchObject({ ok: true, present: true, exePath: f, config: 'Release' })
  })

  it('newest mtime wins across configs and layouts (not Release preference)', async () => {
    const rel = VS('Release')
    const dbg = CM('build', 'Debug')
    const rwd = CM('build-x', 'RelWithDebInfo')
    const r = await findLatestStandalone(P, fakeFs({ [rel]: 'x', [dbg]: 'x', [rwd]: 'x' }, { mtimes: { [rel]: 100, [dbg]: 300, [rwd]: 200 } }))
    expect(r).toMatchObject({ present: true, exePath: dbg, config: 'Debug' })
  })

  it('ignores installers/helpers and non-exe files', async () => {
    const files = {
      [VS('Release', 'unins000.exe')]: 'x',
      [VS('Release', 'Setup.EXE')]: 'x',
      [VS('Release', 'readme.txt')]: 'x',
      [CM('build', 'Debug', 'Ethernauta.dll')]: 'x'
    }
    expect(await findLatestStandalone(P, fakeFs(files, { mtimes: { [VS('Release', 'unins000.exe')]: 999 } }))).toEqual({ ok: true, present: false })
  })

  it('does not treat other artefact folders (Custom, VST3) as standalone', async () => {
    const files = {
      [`${P}/build/juce/juceaide_artefacts/Custom/juceaide.exe`]: 'x',
      [CM('build', 'Release', 'Ethernauta.exe').replace('/Standalone/', '/VST3/')]: 'x'
    }
    expect(await findLatestStandalone(P, fakeFs(files))).toEqual({ ok: true, present: false })
  })

  it('reports absent when the project has no build dirs or does not exist', async () => {
    expect(await findLatestStandalone(P, fakeFs({ [`${P}/src/a.cpp`]: 'x' }))).toEqual({ ok: true, present: false })
    expect(await findLatestStandalone('H:/nope', fakeFs({}))).toEqual({ ok: true, present: false })
  })

  it('treats unreadable directories as empty and still finds others', async () => {
    const good = CM('build-b', 'Release')
    const bad = CM('build-a', 'Release')
    const r = await findLatestStandalone(
      P,
      fakeFs({ [good]: 'x', [bad]: 'x' }, { failList: [`${P}/build-a/Source`], mtimes: { [good]: 5, [bad]: 9 } })
    )
    expect(r).toMatchObject({ present: true, exePath: good })
  })

  it('never throws even if stat rejects', async () => {
    const f = VS('Release')
    const fs = { ...fakeFs({ [f]: 'x' }), stat: async () => { throw new Error('boom') } }
    expect(await findLatestStandalone(P, fs)).toEqual({ ok: true, present: false })
  })

  it('handles Windows separators', async () => {
    const f = 'H:/proj/Millenia/Builds/VisualStudio2026/x64/Release/Standalone Plugin/Millenia.exe'
    const base = fakeFs({ [f]: 'x' }, { mtimes: { [f]: 7 } })
    // Adapter that maps backslash paths to the fake's forward-slash keys.
    const n = (p: string) => p.replace(/\\/g, '/')
    const fs = { ...base, listDir: (p: string) => base.listDir(n(p)), stat: (p: string) => base.stat(n(p)), pathExists: (p: string) => base.pathExists(n(p)) }
    const r = await findLatestStandalone('H:\\proj\\Millenia', fs)
    expect(r).toMatchObject({ present: true, exePath: 'H:\\proj\\Millenia\\Builds\\VisualStudio2026\\x64\\Release\\Standalone Plugin\\Millenia.exe' })
  })
})

describe('launchLatestStandalone', () => {
  it('does not spawn when no build exists', async () => {
    const spawn = vi.fn<SpawnPort>()
    const r = await launchLatestStandalone(P, { fs: fakeFs({}), spawn })
    expect(r).toEqual({ ok: false, error: 'No standalone build found' })
    expect(spawn).not.toHaveBeenCalled()
  })

  it('spawns the discovered exe with its own folder as cwd', async () => {
    const f = VS('Release')
    const spawn = vi.fn<SpawnPort>(async () => ({ ok: true }))
    const r = await launchLatestStandalone(P, { fs: fakeFs({ [f]: 'x' }), spawn })
    expect(r).toEqual({ ok: true })
    expect(spawn).toHaveBeenCalledWith(f, `${P}/Builds/VisualStudio2026/x64/Release/Standalone Plugin`)
  })

  it('computes cwd for backslash paths', async () => {
    const spawn = vi.fn<SpawnPort>(async () => ({ ok: true }))
    const f = 'H:/p/Builds/VisualStudio2026/x64/Release/Standalone Plugin/A.exe'
    const base = fakeFs({ [f]: 'x' })
    const n = (p: string) => p.replace(/\\/g, '/')
    const fs = { ...base, listDir: (p: string) => base.listDir(n(p)), stat: (p: string) => base.stat(n(p)), pathExists: (p: string) => base.pathExists(n(p)) }
    await launchLatestStandalone('H:\\p', { fs, spawn })
    expect(spawn).toHaveBeenCalledWith('H:\\p\\Builds\\VisualStudio2026\\x64\\Release\\Standalone Plugin\\A.exe', 'H:\\p\\Builds\\VisualStudio2026\\x64\\Release\\Standalone Plugin')
  })

  it('propagates spawn failures and never throws', async () => {
    const f = VS('Release')
    const failing = await launchLatestStandalone(P, { fs: fakeFs({ [f]: 'x' }), spawn: async () => ({ ok: false, error: 'EACCES' }) })
    expect(failing).toEqual({ ok: false, error: 'EACCES' })
    const throwing = await launchLatestStandalone(P, { fs: fakeFs({ [f]: 'x' }), spawn: async () => { throw new Error('kaboom') } })
    expect(throwing).toEqual({ ok: false, error: 'kaboom' })
  })
})
