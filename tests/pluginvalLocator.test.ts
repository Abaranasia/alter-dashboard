import { describe, expect, it } from 'vitest'
import { locatePluginval, parseDotEnv, PLUGINVAL_RELEASES_URL, type FileKind, type LocatorPorts } from '../src/core/pluginvalLocator'

type Opts = {
  files?: string[]
  kinds?: Record<string, FileKind>
  env?: Record<string, string | undefined>
  dotenv?: string | null
  platform?: 'win32' | 'posix'
}

/** Case-sensitive fake: only the exact paths listed exist (as regular files unless `kinds` says otherwise). */
function ports(o: Opts = {}): LocatorPorts & { checked: string[] } {
  const checked: string[] = []
  const files = new Set(o.files ?? [])
  return {
    checked,
    env: o.env ?? {},
    platform: o.platform ?? 'win32',
    fileKind: async (p) => {
      checked.push(p)
      return o.kinds?.[p] ?? (files.has(p) ? 'file' : 'missing')
    },
    readEnvFile: async () => o.dotenv ?? null
  }
}

const M = 'C:\\tools\\pluginval.exe'

describe('parseDotEnv', () => {
  it('parses KEY=VALUE, comments, blanks, CRLF and a BOM', () => {
    const text = '\uFEFF# comment\r\n\r\nA=1\r\n  B = two  \r\nC=\r\n'
    expect(parseDotEnv(text)).toEqual({ A: '1', B: 'two', C: '' })
  })

  it('strips matching surrounding quotes only, keeps backslashes verbatim', () => {
    const text = ['A="C:\\Program Files\\pv.exe"', "B='C:\\x y\\pv.exe'", 'C="unterminated', 'D=C:\\a\\b.exe'].join('\n')
    expect(parseDotEnv(text)).toEqual({
      A: 'C:\\Program Files\\pv.exe',
      B: 'C:\\x y\\pv.exe',
      C: '"unterminated',
      D: 'C:\\a\\b.exe'
    })
  })

  it('drops inline comments of unquoted values but not inside quotes', () => {
    expect(parseDotEnv('A=C:\\pv.exe # note\nB="C:\\a #b\\pv.exe" # note')).toEqual({ A: 'C:\\pv.exe', B: 'C:\\a #b\\pv.exe' })
  })

  it('ignores lines without "=" or with an empty/invalid key, and does not expand variables', () => {
    expect(parseDotEnv('junk\n=novalue\n1BAD=x\nA=$HOME/%TEMP%')).toEqual({ A: '$HOME/%TEMP%' })
  })

  it('the last duplicate wins', () => {
    expect(parseDotEnv('A=1\nA=2')).toEqual({ A: '2' })
  })
})

describe('locatePluginval: resolution order', () => {
  it('manifest path wins over everything else', async () => {
    const p = ports({ files: [M, 'D:\\env\\pv.exe'], env: { PLUGINVAL_PATH: 'D:\\env\\pv.exe' } })
    expect(await locatePluginval(M, p)).toEqual({ ok: true, path: M, source: 'manifest' })
  })

  it('explicit manifest path that is missing fails and does not fall through', async () => {
    const p = ports({ files: ['D:\\env\\pv.exe'], env: { PLUGINVAL_PATH: 'D:\\env\\pv.exe' } })
    const r = await locatePluginval(M, p)
    expect(r).toMatchObject({ ok: false, code: 'pluginval-explicit-missing' })
    expect(!r.ok && r.error).toContain(M)
    expect(!r.ok && r.error).toContain('validate.pluginval')
  })

  it('explicit manifest path that is a symlink is rejected', async () => {
    const r = await locatePluginval(M, ports({ kinds: { [M]: 'symlink' } }))
    expect(r).toMatchObject({ ok: false, code: 'pluginval-explicit-missing' })
    expect(!r.ok && r.error).toMatch(/symbolic link|not a regular file/)
  })

  it('PLUGINVAL_PATH from the process env is used next', async () => {
    const e = 'D:\\env\\pv.exe'
    const p = ports({ files: [e], env: { PLUGINVAL_PATH: e }, dotenv: 'PLUGINVAL_PATH=D:\\dot\\pv.exe' })
    expect(await locatePluginval(undefined, p)).toEqual({ ok: true, path: e, source: 'env' })
  })

  it('.env is used when the process env has no PLUGINVAL_PATH', async () => {
    const d = 'D:\\dot\\pv.exe'
    const p = ports({ files: [d], dotenv: `# c\nPLUGINVAL_PATH="${d}"\nOTHER=1` })
    expect(await locatePluginval(undefined, p)).toEqual({ ok: true, path: d, source: '.env' })
  })

  it('process env var set but missing: specific error naming the env var, no fall-through to .env', async () => {
    const p = ports({ files: ['D:\\dot\\pv.exe'], env: { PLUGINVAL_PATH: 'D:\\gone\\pv.exe' }, dotenv: 'PLUGINVAL_PATH=D:\\dot\\pv.exe' })
    const r = await locatePluginval(undefined, p)
    expect(r).toMatchObject({ ok: false, code: 'pluginval-env-invalid' })
    expect(!r.ok && r.error).toContain('PLUGINVAL_PATH')
    expect(!r.ok && r.error).toContain('D:\\gone\\pv.exe')
    expect(!r.ok && r.error).not.toContain('.env')
  })

  it('.env value that does not exist names the .env source and the path', async () => {
    const r = await locatePluginval(undefined, ports({ dotenv: 'PLUGINVAL_PATH=D:\\gone\\pv.exe' }))
    expect(r).toMatchObject({ ok: false, code: 'pluginval-env-invalid' })
    expect(!r.ok && r.error).toContain('.env')
    expect(!r.ok && r.error).toContain('D:\\gone\\pv.exe')
  })

  it('relative PLUGINVAL_PATH is rejected without touching the filesystem', async () => {
    const p = ports({ dotenv: 'PLUGINVAL_PATH=tools\\pv.exe' })
    const r = await locatePluginval(undefined, p)
    expect(r).toMatchObject({ ok: false, code: 'pluginval-env-invalid' })
    expect(!r.ok && r.error).toContain('absolute')
    expect(p.checked).toEqual([])
  })

  it('an empty PLUGINVAL_PATH counts as unset', async () => {
    const d = 'D:\\dot\\pv.exe'
    const p = ports({ files: [d], env: { PLUGINVAL_PATH: '  ' }, dotenv: `PLUGINVAL_PATH=${d}` })
    expect(await locatePluginval(undefined, p)).toMatchObject({ ok: true, source: '.env' })
  })

  it('PLUGINVAL_PATH pointing at a symlink is rejected', async () => {
    const e = 'D:\\env\\pv.exe'
    const r = await locatePluginval(undefined, ports({ kinds: { [e]: 'symlink' }, env: { PLUGINVAL_PATH: e } }))
    expect(r).toMatchObject({ ok: false, code: 'pluginval-env-invalid' })
  })

  it('PLUGINVAL_PATH pointing at a directory is rejected', async () => {
    const e = 'D:\\env'
    const r = await locatePluginval(undefined, ports({ kinds: { [e]: 'other' }, env: { PLUGINVAL_PATH: e } }))
    expect(r).toMatchObject({ ok: false, code: 'pluginval-env-invalid' })
  })
})

describe('locatePluginval: PATH scan', () => {
  it('finds pluginval.exe in a PATH directory on Windows (env key is case-insensitive)', async () => {
    const exe = 'C:\\b\\pluginval.exe'
    const p = ports({ files: [exe], env: { Path: 'C:\\a;"C:\\b";;relative' } })
    expect(await locatePluginval(undefined, p)).toEqual({ ok: true, path: exe, source: 'PATH' })
  })

  it('honours PATHEXT order and only accepts exe/cmd/bat', async () => {
    const files = ['C:\\a\\pluginval.cmd', 'C:\\a\\pluginval.bat', 'C:\\a\\pluginval.vbs']
    const p = ports({ files, env: { PATH: 'C:\\a', PATHEXT: '.VBS;.BAT;.CMD;.EXE' } })
    expect(await locatePluginval(undefined, p)).toMatchObject({ ok: true, path: 'C:\\a\\pluginval.bat', source: 'PATH' })
  })

  it('defaults to .exe, .cmd, .bat when PATHEXT is unset; earlier directories win', async () => {
    const p = ports({ files: ['C:\\a\\pluginval.cmd', 'C:\\b\\pluginval.exe'], env: { PATH: 'C:\\a;C:\\b' } })
    expect(await locatePluginval(undefined, p)).toMatchObject({ path: 'C:\\a\\pluginval.cmd' })
  })

  it('uses the plain name and ":" separator on non-Windows', async () => {
    const p = ports({ platform: 'posix', files: ['/opt/bin/pluginval'], env: { PATH: '/usr/bin:/opt/bin' } })
    expect(await locatePluginval(undefined, p)).toEqual({ ok: true, path: '/opt/bin/pluginval', source: 'PATH' })
  })

  it('skips a symlink in PATH and keeps looking', async () => {
    const p = ports({
      files: ['C:\\b\\pluginval.exe'],
      kinds: { 'C:\\a\\pluginval.exe': 'symlink' },
      env: { PATH: 'C:\\a;C:\\b' }
    })
    expect(await locatePluginval(undefined, p)).toMatchObject({ path: 'C:\\b\\pluginval.exe' })
  })
})

describe('locatePluginval: standard Windows folders', () => {
  const env = { PATH: 'C:\\nothing', ProgramFiles: 'C:\\Program Files', 'ProgramFiles(x86)': 'C:\\Program Files (x86)', LOCALAPPDATA: 'C:\\Users\\u\\AppData\\Local' }

  it.each([
    ['C:\\Program Files\\pluginval\\pluginval.exe'],
    ['C:\\Program Files (x86)\\pluginval\\pluginval.exe'],
    ['C:\\Users\\u\\AppData\\Local\\Programs\\pluginval\\pluginval.exe']
  ])('finds %s', async (exe) => {
    expect(await locatePluginval(undefined, ports({ files: [exe], env }))).toEqual({ ok: true, path: exe, source: 'standard-folder' })
  })

  it('checks the folders in order and skips unset bases', async () => {
    const p = ports({ env: { PATH: '', LOCALAPPDATA: 'C:\\L' } })
    await locatePluginval(undefined, p)
    expect(p.checked).toEqual(['C:\\L\\Programs\\pluginval\\pluginval.exe'])
  })

  it('PATH wins over the standard folders', async () => {
    const p = ports({ files: ['C:\\nothing\\pluginval.exe', 'C:\\Program Files\\pluginval\\pluginval.exe'], env })
    expect(await locatePluginval(undefined, p)).toMatchObject({ source: 'PATH' })
  })

  it('does not look in Windows folders on other platforms', async () => {
    const p = ports({ platform: 'posix', env: { PATH: '/x', ProgramFiles: '/pf' } })
    await locatePluginval(undefined, p)
    expect(p.checked).toEqual(['/x/pluginval'])
  })
})

describe('locatePluginval: not found', () => {
  it('returns a typed error listing what was checked and how to fix it', async () => {
    const r = await locatePluginval(undefined, ports({ env: { PATH: 'C:\\a' } }))
    expect(r).toMatchObject({ ok: false, code: 'pluginval-not-found' })
    const msg = !r.ok ? r.error : ''
    for (const s of ['validate.pluginval', 'plugins.yaml', 'PLUGINVAL_PATH', '.env', 'PATH', 'standard', PLUGINVAL_RELEASES_URL]) {
      expect(msg).toContain(s)
    }
  })

  it('never throws when the file-kind port rejects: the candidate counts as missing', async () => {
    const p = { ...ports({ env: { PATH: 'C:\\a' } }), fileKind: async () => Promise.reject(new Error('EPERM')) }
    expect(await locatePluginval(undefined, p)).toMatchObject({ ok: false, code: 'pluginval-not-found' })
  })

  it('never throws when reading .env rejects', async () => {
    const p = { ...ports(), readEnvFile: async () => Promise.reject(new Error('EPERM')) }
    expect(await locatePluginval(undefined, p)).toMatchObject({ ok: false, code: 'pluginval-not-found' })
  })
})
