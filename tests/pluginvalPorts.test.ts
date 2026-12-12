import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { locatePluginval } from '../src/core/pluginvalLocator'
import { nodeLocatorPorts } from '../src/main/pluginvalPorts'

let dir: string
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'alter-pv-'))
})
afterAll(() => rmSync(dir, { recursive: true, force: true }))

describe('nodeLocatorPorts (real filesystem)', () => {
  it('classifies files, directories and missing paths', async () => {
    const file = join(dir, 'pluginval.exe')
    writeFileSync(file, 'x')
    const ports = nodeLocatorPorts(dir, {})
    expect(await ports.fileKind(file)).toBe('file')
    expect(await ports.fileKind(dir)).toBe('other')
    expect(await ports.fileKind(join(dir, 'nope'))).toBe('missing')
  })

  it('classifies a symlink as symlink when the OS allows creating one', async () => {
    const target = join(dir, 'real.exe')
    const link = join(dir, 'link.exe')
    writeFileSync(target, 'x')
    try {
      symlinkSync(target, link)
    } catch {
      return // no symlink privilege on this machine
    }
    expect(await nodeLocatorPorts(dir, {}).fileKind(link)).toBe('symlink')
  })

  it('reads .env from the app directory, null when absent', async () => {
    const ports = nodeLocatorPorts(dir, {})
    expect(await ports.readEnvFile()).toBeNull()
    writeFileSync(join(dir, '.env'), 'PLUGINVAL_PATH=x\n')
    expect(await ports.readEnvFile()).toBe('PLUGINVAL_PATH=x\n')
  })

  it('end to end: .env value pointing at a real file resolves', async () => {
    const app = join(dir, 'app')
    mkdirSync(app)
    const exe = join(dir, 'pv-real.exe')
    writeFileSync(exe, 'x')
    writeFileSync(join(app, '.env'), `PLUGINVAL_PATH="${exe}"\n`)
    const r = await locatePluginval(undefined, nodeLocatorPorts(app, {}))
    expect(r).toEqual({ ok: true, path: exe, source: '.env' })
  })
})
