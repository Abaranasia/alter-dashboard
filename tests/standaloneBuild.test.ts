import { describe, expect, it, vi } from 'vitest'
import { findLatestStandalone, isHelperStem, launchLatestStandalone, type SpawnPort } from '../src/core/standaloneBuild'
import { fakeFs } from './fakeFs'
import type { FsPort } from '../src/core/fs'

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

  it('never throws even if lstat rejects', async () => {
    const f = VS('Release')
    const fs = { ...fakeFs({ [f]: 'x' }), lstat: async () => { throw new Error('boom') } }
    expect(await findLatestStandalone(P, fs)).toEqual({ ok: true, present: false })
  })

  it('handles Windows separators', async () => {
    const f = 'H:/proj/Millenia/Builds/VisualStudio2026/x64/Release/Standalone Plugin/Millenia.exe'
    const base = fakeFs({ [f]: 'x' }, { mtimes: { [f]: 7 } })
    // Adapter that maps backslash paths to the fake's forward-slash keys.
    const n = (p: string) => p.replace(/\\/g, '/')
    const fs = { ...base, listDir: (p: string) => base.listDir(n(p)), stat: (p: string) => base.stat(n(p)), lstat: (p: string) => base.lstat(n(p)), realpath: async (p: string) => p, pathExists: (p: string) => base.pathExists(n(p)) }
    const r = await findLatestStandalone('H:\\proj\\Millenia', fs)
    expect(r).toMatchObject({ present: true, exePath: 'H:\\proj\\Millenia\\Builds\\VisualStudio2026\\x64\\Release\\Standalone Plugin\\Millenia.exe' })
  })
})

describe('helper executable rule', () => {
  const found = async (file: string) => {
    const f = VS('Release', file)
    return findLatestStandalone(P, fakeFs({ [f]: 'x' }))
  }

  it.each(['CrashSynth.exe', 'SetupSynth.exe', 'InstallerLab.exe', 'RedistDrums.exe', 'Reinstall Echo.exe'])(
    'keeps real plugin %s',
    async (file) => {
      expect(await found(file)).toMatchObject({ ok: true, present: true })
    }
  )

  it('stays fast on pathological stems (no regex backtracking blow-up) and keeps them', () => {
    for (const stem of ['setup' + '1'.repeat(40) + 'x', 'setup' + '1_'.repeat(30) + 'x', 'install' + '-1.1'.repeat(30) + '!']) {
      const t0 = performance.now()
      const helper = isHelperStem(stem)
      expect(performance.now() - t0).toBeLessThan(200)
      expect(helper).toBe(false)
    }
  })

  it.each(['setup-1.2.exe', 'install_v2.exe', 'Uninstaller_win64.exe', 'setup_x64_1.0.exe'])('ignores versioned helper %s', async (file) => {
    expect(await found(file)).toEqual({ ok: true, present: false })
  })

  it.each(['unins000.exe', 'Setup.EXE', 'setup_x64.exe', 'Installer.exe', 'install.exe', 'vc_redist.x64.exe', 'vcredist_x86.exe', 'crashpad_handler.exe', 'CrashReporter.exe', 'CrashReport.exe'])(
    'ignores helper %s',
    async (file) => {
      expect(await found(file)).toEqual({ ok: true, present: false })
    }
  )
})

describe('build root detection', () => {
  const at = (dir: string) => `${P}/${dir}/Proj_artefacts/Release/Standalone/Proj.exe`

  it.each(['build64', 'buildRelease', 'build2', 'Build', 'Builds', 'build-x', 'cmake-build-release', 'out'])('scans %s', async (dir) => {
    expect(await findLatestStandalone(P, fakeFs({ [at(dir)]: 'x' }))).toMatchObject({ present: true, exePath: at(dir) })
  })

  it.each(['rebuild', 'src', 'prebuild', 'output'])('does not scan %s', async (dir) => {
    expect(await findLatestStandalone(P, fakeFs({ [at(dir)]: 'x' }))).toEqual({ ok: true, present: false })
  })
})

describe('scan bounds', () => {
  const instrument = (fs: ReturnType<typeof fakeFs>, delay: (p: string) => number = () => 1) => {
    const stats = { inFlight: 0, max: 0, lists: 0 }
    const wrap = <A extends unknown[], R>(fn: (...a: A) => Promise<R>, count: boolean) =>
      async (p: string, ...rest: unknown[]) => {
        if (count) stats.lists++
        stats.inFlight++
        stats.max = Math.max(stats.max, stats.inFlight)
        try {
          await new Promise((r) => setTimeout(r, delay(p)))
          return await (fn as (...a: unknown[]) => Promise<R>)(p, ...rest)
        } finally {
          stats.inFlight--
        }
      }
    return { stats, fs: { ...fs, listDir: wrap(fs.listDir, true), stat: wrap(fs.stat, false), lstat: wrap(fs.lstat, false) } as typeof fs }
  }

  const wide = (n: number) => {
    const files: Record<string, string> = {}
    for (let i = 0; i < n; i++) files[`${P}/build/p${i}_artefacts/Release/Standalone/P${i}.exe`] = 'x'
    return files
  }

  it('never exceeds the concurrency limit', async () => {
    const { fs, stats } = instrument(fakeFs(wide(40)))
    const r = await findLatestStandalone(P, fs)
    expect(r).toMatchObject({ ok: true, present: true })
    expect(stats.max).toBeLessThanOrEqual(8)
    expect(stats.max).toBeGreaterThan(1)
  })

  it('honours a custom concurrency option', async () => {
    const { fs, stats } = instrument(fakeFs(wide(20)))
    await findLatestStandalone(P, fs, { concurrency: 2 })
    expect(stats.max).toBeLessThanOrEqual(2)
  })

  describe('directory budget', () => {
    const EARLY = `${P}/build-a/Early_artefacts/Release/Standalone/Early.exe`
    const LATE = `${P}/build-z/d9/e/f/g/h/Late_artefacts/Release/Standalone/Late.exe`
    // Shallow, sorted-first Early (3 listed levels) vs. a deep junk forest under build-z hiding Late (8 levels).
    const forest = (withEarly: boolean) => {
      const files: Record<string, string> = { [LATE]: 'x' }
      if (withEarly) files[EARLY] = 'x'
      for (let i = 0; i < 10; i++) files[`${P}/build-z/d${i}/e/f/g/h/junk.txt`] = 'x'
      return files
    }
    const mtimes = { [EARLY]: 100, [LATE]: 900 } // Late is newer: only the cutoff can make Early win
    const BUDGET = 15

    it('returns the early in-budget exe, never reaches deeper content, and bounds listDir calls', async () => {
      const { fs, stats } = instrument(fakeFs(forest(true), { mtimes }))
      const r = await findLatestStandalone(P, fs, { maxDirs: BUDGET })
      expect(r).toMatchObject({ ok: true, present: true, exePath: EARLY, config: 'Release' })
      // budget + project root listing + the one standalone folder listed for exes
      expect(stats.lists).toBeLessThanOrEqual(BUDGET + 1 + 1)
    })

    it('does not find a build located beyond the budget (but finds it with the default budget)', async () => {
      const only = { [LATE]: 'x', ...Object.fromEntries(Object.keys(forest(false)).map((k) => [k, 'x'])) }
      expect(await findLatestStandalone(P, fakeFs(only), { maxDirs: BUDGET })).toEqual({ ok: true, present: false })
      expect(await findLatestStandalone(P, fakeFs(only))).toMatchObject({ present: true, exePath: LATE })
    })
  })

  it('degrades to "absent" (never throws) when the budget runs out before any build', async () => {
    const f = VS('Release')
    expect(await findLatestStandalone(P, fakeFs({ [f]: 'x' }), { maxDirs: 1 })).toEqual({ ok: true, present: false })
  })

  it('is deterministic regardless of listDir latency (mtime then path tie-break)', async () => {
    const files = wide(15)
    const mtimes: Record<string, number> = {}
    for (const k of Object.keys(files)) mtimes[k] = 500
    const expected = `${P}/build/p0_artefacts/Release/Standalone/P0.exe`
    let seed = 1
    for (let run = 0; run < 5; run++) {
      const lat = new Map<string, number>()
      const { fs } = instrument(fakeFs(files, { mtimes }), (p) => {
        if (!lat.has(p)) lat.set(p, (seed = (seed * 48271) % 2147483647) % 7)
        return lat.get(p)!
      })
      expect(await findLatestStandalone(P, fs)).toMatchObject({ exePath: expected })
    }
  })
})

const norm = (p: string) => p.replace(/\\/g, '/')
const inside = (root: string, target: string) => norm(target) === norm(root) || norm(target).startsWith(norm(root) + '/')

describe('findLatestStandalone link policy', () => {
  const dir = `${P}/Builds/VisualStudio2026/x64/Release/Standalone Plugin`

  it('ignores an exe that is a symlink/junction even when it is the newest', async () => {
    const link = VS('Release', 'Evil.exe')
    const real = VS('Release', 'Real.exe')
    const fs = fakeFs({ [link]: 'x', [real]: 'x' }, { links: { [link]: 'C:/outside/evil.exe' }, mtimes: { [link]: 999, [real]: 1 } })
    expect(await findLatestStandalone(P, fs)).toMatchObject({ present: true, exePath: real })
  })

  it('reports absent when the only exe is a link', async () => {
    const link = VS('Release', 'Evil.exe')
    const fs = fakeFs({ [link]: 'x' }, { links: { [link]: 'C:/outside/evil.exe' } })
    expect(await findLatestStandalone(P, fs)).toEqual({ ok: true, present: false })
  })

  it('does not descend into a linked Standalone folder', async () => {
    const fs = fakeFs({ [VS('Release')]: 'x' }, { links: { [dir]: 'C:/outside' } })
    expect(await findLatestStandalone(P, fs)).toEqual({ ok: true, present: false })
  })

  it('does not descend into a linked intermediate folder', async () => {
    const fs = fakeFs({ [VS('Release')]: 'x' }, { links: { [`${P}/Builds/VisualStudio2026/x64`]: 'C:/outside' } })
    expect(await findLatestStandalone(P, fs)).toEqual({ ok: true, present: false })
  })

  it('ignores a linked build root', async () => {
    const fs = fakeFs({ [VS('Release')]: 'x' }, { links: { [`${P}/Builds`]: 'C:/outside' } })
    expect(await findLatestStandalone(P, fs)).toEqual({ ok: true, present: false })
  })
})

describe('Projucer GUI app layout (Builds/VisualStudio*/<arch>/<Config>/App)', () => {
  const APP = (cfg: string, file = 'Berlin.exe', vs = 'VisualStudio2026') => `${P}/Builds/${vs}/x64/${cfg}/App/${file}`

  it('finds the exe in App with the config name', async () => {
    const f = APP('Debug')
    const r = await findLatestStandalone(P, fakeFs({ [f]: 'x' }, { mtimes: { [f]: Date.UTC(2026, 10, 18, 9, 0) } }))
    expect(r).toEqual({ ok: true, present: true, exePath: f, builtAt: '2026-11-18T09:00:00.000Z', config: 'Debug' })
  })

  it('newest wins across Debug and Release App folders', async () => {
    const dbg = APP('Debug')
    const rel = APP('Release')
    const r = await findLatestStandalone(P, fakeFs({ [dbg]: 'x', [rel]: 'x' }, { mtimes: { [dbg]: 300, [rel]: 100 } }))
    expect(r).toMatchObject({ present: true, exePath: dbg, config: 'Debug' })
  })

  it('coexists with the Standalone Plugin layout (newest overall wins)', async () => {
    const app = APP('Debug')
    const plug = VS('Release')
    expect(await findLatestStandalone(P, fakeFs({ [app]: 'x', [plug]: 'x' }, { mtimes: { [app]: 300, [plug]: 100 } }))).toMatchObject({ exePath: app })
    expect(await findLatestStandalone(P, fakeFs({ [app]: 'x', [plug]: 'x' }, { mtimes: { [app]: 100, [plug]: 300 } }))).toMatchObject({ exePath: plug })
  })

  it('ignores build junk and helpers in App', async () => {
    const files = Object.fromEntries(['Berlin.obj', 'Berlin.pdb', 'Berlin.ilk', 'Berlin.recipe', 'Berlin.log', 'unins000.exe'].map((n) => [APP('Debug', n), 'x']))
    expect(await findLatestStandalone(P, fakeFs(files, { mtimes: { [APP('Debug', 'Berlin.pdb')]: 999 } }))).toEqual({ ok: true, present: false })
  })

  it('newest exe wins regardless of name (manual copy next to the real exe)', async () => {
    const real = APP('Debug', 'Berlin.exe')
    const copy = APP('Debug', 'Berlin - copia.exe')
    expect((await findLatestStandalone(P, fakeFs({ [real]: 'x', [copy]: 'x' }, { mtimes: { [real]: 200, [copy]: 100 } })))).toMatchObject({ exePath: real })
    expect((await findLatestStandalone(P, fakeFs({ [real]: 'x', [copy]: 'x' }, { mtimes: { [real]: 100, [copy]: 200 } })))).toMatchObject({ exePath: copy })
  })

  it('does not descend into a linked App folder', async () => {
    const fs = fakeFs({ [APP('Debug')]: 'x' }, { links: { [`${P}/Builds/VisualStudio2026/x64/Debug/App`]: 'C:/outside' } })
    expect(await findLatestStandalone(P, fs)).toEqual({ ok: true, present: false })
  })

  it('ignores a symlinked exe in App even when newest', async () => {
    const link = APP('Debug', 'Evil.exe')
    const real = APP('Debug', 'Berlin.exe')
    const fs = fakeFs({ [link]: 'x', [real]: 'x' }, { links: { [link]: 'C:/outside/evil.exe' }, mtimes: { [link]: 999, [real]: 1 } })
    expect(await findLatestStandalone(P, fs)).toMatchObject({ exePath: real })
  })

  it.each([
    ['a cmake-style tree', `${P}/build/App/Release/App/Berlin.exe`],
    ['a non-VisualStudio folder at the same depth', `${P}/Builds/Other/x64/Debug/App/Berlin.exe`],
    ['directly under the VisualStudio folder', `${P}/Builds/VisualStudio2026/App/Berlin.exe`],
    ['directly under the arch folder', `${P}/Builds/VisualStudio2026/x64/App/Berlin.exe`],
    ['one level too deep', `${P}/Builds/VisualStudio2026/x64/Debug/sub/App/Berlin.exe`],
    ['inside node_modules', `${P}/Builds/node_modules/foo/App/Berlin.exe`],
    ['outside any build root', `${P}/src/VisualStudio2026/x64/Debug/App/Berlin.exe`],
    ['a root-level App', `${P}/App/Berlin.exe`],
    ['a build root App', `${P}/Builds/App/Berlin.exe`]
  ])('ignores App %s', async (_name, file) => {
    expect(await findLatestStandalone(P, fakeFs({ [file]: 'x' }))).toEqual({ ok: true, present: false })
  })

  it('respects the directory budget (needs build root, VS, arch and config listings)', async () => {
    const files = { [APP('Debug')]: 'x' }
    expect(await findLatestStandalone(P, fakeFs(files), { maxDirs: 3 })).toEqual({ ok: true, present: false })
    expect(await findLatestStandalone(P, fakeFs(files), { maxDirs: 4 })).toMatchObject({ present: true, exePath: APP('Debug') })
  })

  it('launch re-resolves and verifies the App exe, spawning with App as cwd', async () => {
    const f = APP('Debug')
    const spawn = vi.fn<SpawnPort>(async () => ({ ok: true }))
    expect(await launchLatestStandalone(P, { fs: fakeFs({ [f]: 'x' }), spawn, isInside: inside })).toEqual({ ok: true })
    expect(spawn).toHaveBeenCalledWith(f, `${P}/Builds/VisualStudio2026/x64/Debug/App`)
  })

  it('launch refuses when the App exe changed since discovery', async () => {
    const f = APP('Debug')
    const base = fakeFs({ [f]: 'x' }, { mtimes: { [f]: 5 } })
    let calls = 0
    const fs = { ...base, lstat: async (p: string) => { const st = await base.lstat(p); return st && p === f && ++calls > 1 ? { ...st, mtimeMs: 6 } : st } }
    const spawn = vi.fn<SpawnPort>()
    const r = await launchLatestStandalone(P, { fs, spawn, isInside: inside })
    expect(r).toMatchObject({ ok: false })
    expect(spawn).not.toHaveBeenCalled()
  })
})

describe('launchLatestStandalone', () => {
  it('does not spawn when no build exists', async () => {
    const spawn = vi.fn<SpawnPort>()
    const r = await launchLatestStandalone(P, { fs: fakeFs({}), spawn, isInside: inside })
    expect(r).toEqual({ ok: false, error: 'No standalone build found' })
    expect(spawn).not.toHaveBeenCalled()
  })

  it('spawns the discovered exe with its own folder as cwd', async () => {
    const f = VS('Release')
    const spawn = vi.fn<SpawnPort>(async () => ({ ok: true }))
    const r = await launchLatestStandalone(P, { fs: fakeFs({ [f]: 'x' }), spawn, isInside: inside })
    expect(r).toEqual({ ok: true })
    expect(spawn).toHaveBeenCalledWith(f, `${P}/Builds/VisualStudio2026/x64/Release/Standalone Plugin`)
  })

  it('passes the spawned pid through to the caller', async () => {
    const f = VS('Release')
    const spawn = vi.fn<SpawnPort>(async () => ({ ok: true, pid: 4242 }))
    const r = await launchLatestStandalone(P, { fs: fakeFs({ [f]: 'x' }), spawn, isInside: inside })
    expect(r).toEqual({ ok: true, pid: 4242 })
  })

  it('computes cwd for backslash paths', async () => {
    const spawn = vi.fn<SpawnPort>(async () => ({ ok: true }))
    const f = 'H:/p/Builds/VisualStudio2026/x64/Release/Standalone Plugin/A.exe'
    const base = fakeFs({ [f]: 'x' })
    const n = (p: string) => p.replace(/\\/g, '/')
    const fs = { ...base, listDir: (p: string) => base.listDir(n(p)), stat: (p: string) => base.stat(n(p)), lstat: (p: string) => base.lstat(n(p)), realpath: async (p: string) => p, pathExists: (p: string) => base.pathExists(n(p)) }
    await launchLatestStandalone('H:\\p', { fs, spawn, isInside: inside })
    expect(spawn).toHaveBeenCalledWith('H:\\p\\Builds\\VisualStudio2026\\x64\\Release\\Standalone Plugin\\A.exe', 'H:\\p\\Builds\\VisualStudio2026\\x64\\Release\\Standalone Plugin')
  })

  it('propagates spawn failures and never throws', async () => {
    const f = VS('Release')
    const failing = await launchLatestStandalone(P, { fs: fakeFs({ [f]: 'x' }), spawn: async () => ({ ok: false, error: 'EACCES' }), isInside: inside })
    expect(failing).toEqual({ ok: false, error: 'EACCES' })
    const throwing = await launchLatestStandalone(P, { fs: fakeFs({ [f]: 'x' }), spawn: async () => { throw new Error('kaboom') }, isInside: inside })
    expect(throwing).toEqual({ ok: false, error: 'kaboom' })
  })
  describe('launch-time verification', () => {
    const f = VS('Release')
    /** From the second lstat of `f` on (i.e. after discovery), report `patch`; everything else is untouched. */
    const swapAfterDiscovery = (base: FsPort, patch: Partial<Awaited<ReturnType<FsPort['lstat']>> & object> | null): FsPort => {
      let calls = 0
      return {
        ...base,
        lstat: async (p) => {
          const st = await base.lstat(p)
          if (p !== f || ++calls < 2) return st
          return patch === null ? null : { ...st!, ...patch }
        }
      }
    }
    const run = (fs: FsPort) => {
      const spawn = vi.fn<SpawnPort>(async () => ({ ok: true }))
      return launchLatestStandalone(P, { fs, spawn, isInside: inside }).then((r) => ({ r, spawn }))
    }

    it('does not spawn when the exe became a link after discovery', async () => {
      const { r, spawn } = await run(swapAfterDiscovery(fakeFs({ [f]: 'x' }), { isSymbolicLink: true, isFile: false }))
      expect(r).toMatchObject({ ok: false })
      expect(r.ok === false && r.error).toMatch(/link/i)
      expect(spawn).not.toHaveBeenCalled()
    })

    it('does not spawn when the exe vanished after discovery', async () => {
      const { r, spawn } = await run(swapAfterDiscovery(fakeFs({ [f]: 'x' }), null))
      expect(r).toMatchObject({ ok: false })
      expect(r.ok === false && r.error).toMatch(/no longer exists/i)
      expect(spawn).not.toHaveBeenCalled()
    })

    it('does not spawn when the exe is no longer a regular file', async () => {
      const { r, spawn } = await run(swapAfterDiscovery(fakeFs({ [f]: 'x' }), { isFile: false }))
      expect(r).toMatchObject({ ok: false })
      expect(r.ok === false && r.error).toMatch(/regular file/i)
      expect(spawn).not.toHaveBeenCalled()
    })

    it('does not spawn when the mtime changed between discovery and launch', async () => {
      const { r, spawn } = await run(swapAfterDiscovery(fakeFs({ [f]: 'x' }, { mtimes: { [f]: 5 } }), { mtimeMs: 6 }))
      expect(r).toMatchObject({ ok: false })
      expect(r.ok === false && r.error).toMatch(/changed/i)
      expect(spawn).not.toHaveBeenCalled()
    })

    it('does not spawn when the exe realpath is outside the project root', async () => {
      const base = fakeFs({ [f]: 'x' })
      const fs: FsPort = { ...base, realpath: async (p) => (p === f ? 'C:/outside/evil.exe' : p) }
      const { r, spawn } = await run(fs)
      expect(r).toMatchObject({ ok: false })
      expect(r.ok === false && r.error).toMatch(/outside the project/i)
      expect(spawn).not.toHaveBeenCalled()
    })

    it('does not spawn when the project root itself is a link to somewhere else', async () => {
      const base = fakeFs({ [f]: 'x' })
      const fs: FsPort = { ...base, realpath: async (p) => (p === P ? 'C:/elsewhere' : p) }
      const { r, spawn } = await run(fs)
      expect(r).toMatchObject({ ok: false })
      expect(spawn).not.toHaveBeenCalled()
    })

    it('does not spawn when realpath fails', async () => {
      const base = fakeFs({ [f]: 'x' })
      const { r, spawn } = await run({ ...base, realpath: async () => { throw new Error('EPERM') } })
      expect(r).toMatchObject({ ok: false })
      expect(spawn).not.toHaveBeenCalled()
    })

    it('still spawns on the happy path', async () => {
      const { r, spawn } = await run(fakeFs({ [f]: 'x' }, { mtimes: { [f]: 5 } }))
      expect(r).toEqual({ ok: true })
      expect(spawn).toHaveBeenCalledTimes(1)
    })
  })
})
