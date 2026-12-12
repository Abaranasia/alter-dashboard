import { isAbsolute as isPosixAbsolute } from 'node:path/posix'
import { isAbsolute as isWin32Absolute } from 'node:path/win32'
import { joinPath } from './fs'

export const PLUGINVAL_RELEASES_URL = 'https://github.com/Tracktion/pluginval/releases'

export type FileKind = 'file' | 'symlink' | 'other' | 'missing'

/** Everything the locator needs from the outside world; injected so the logic stays pure and testable. */
export interface LocatorPorts {
  env: Readonly<Record<string, string | undefined>>
  platform: 'win32' | 'posix'
  /** Describes the path itself (never follows a final link). 'other' covers directories, devices, etc. */
  fileKind: (path: string) => Promise<FileKind>
  /** Text of the `.env` file next to plugins.yaml, or null when it does not exist / cannot be read. */
  readEnvFile: () => Promise<string | null>
}

export type PluginvalSource = 'manifest' | 'env' | '.env' | 'PATH' | 'standard-folder'

export type LocateResult =
  | { ok: true; path: string; source: PluginvalSource }
  | { ok: false; code: 'pluginval-explicit-missing' | 'pluginval-env-invalid' | 'pluginval-not-found'; error: string }

const ENV_KEY = 'PLUGINVAL_PATH'

/**
 * Minimal `.env` parser: `KEY=VALUE` lines, `#` comments, blank lines, matching surrounding quotes stripped.
 * No escapes (Windows backslashes stay verbatim) and no variable expansion. An unquoted value ends at a
 * whitespace-preceded `#`. The last duplicate wins.
 */
export function parseDotEnv(text: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const rawLine of text.replace(/^﻿/, '').split(/\r?\n/)) {
    const line = rawLine.trim()
    if (line === '' || line.startsWith('#')) continue
    const eq = line.indexOf('=')
    if (eq < 0) continue
    const key = line.slice(0, eq).trim()
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue
    let value = line.slice(eq + 1).trim()
    const quoted = /^(["'])(.*?)\1(?:\s+#.*)?$/.exec(value)
    if (quoted) value = quoted[2]!
    else value = value.replace(/\s+#.*$/, '').trim()
    out[key] = value
  }
  return out
}

function getEnv(env: LocatorPorts['env'], name: string, platform: LocatorPorts['platform']): string | undefined {
  if (env[name] !== undefined) return env[name]
  if (platform !== 'win32') return undefined
  const key = Object.keys(env).find((k) => k.toLowerCase() === name.toLowerCase())
  return key === undefined ? undefined : env[key]
}

const isAbs = (p: string, platform: LocatorPorts['platform']): boolean => (platform === 'win32' ? isWin32Absolute(p) : isPosixAbsolute(p))

async function kindOf(ports: LocatorPorts, path: string): Promise<FileKind> {
  try {
    return await ports.fileKind(path)
  } catch {
    return 'missing'
  }
}

const describeKind = (k: FileKind): string =>
  k === 'symlink' ? 'is a symbolic link or junction (not allowed)' : k === 'other' ? 'is not a regular file' : 'does not exist'

const WIN_EXTS = ['.exe', '.cmd', '.bat']

function pathExts(env: LocatorPorts['env'], platform: LocatorPorts['platform']): string[] {
  if (platform !== 'win32') return ['']
  const listed = (getEnv(env, 'PATHEXT', platform) ?? '')
    .split(';')
    .map((e) => e.trim().toLowerCase())
    .filter((e) => WIN_EXTS.includes(e))
  return listed.length > 0 ? [...new Set(listed)] : WIN_EXTS
}

function notFound(platform: LocatorPorts['platform']): LocateResult {
  const standard = platform === 'win32' ? ' (%ProgramFiles%, %ProgramFiles(x86)%, %LOCALAPPDATA%\\Programs)' : ''
  return {
    ok: false,
    code: 'pluginval-not-found',
    error: [
      'pluginval was not found. Checked: validate.pluginval in plugins.yaml (not set),',
      `${ENV_KEY} in the environment and in a .env file next to plugins.yaml (not set), the PATH directories,`,
      `and the standard install folders${standard}.`,
      `Fix: set validate.pluginval in plugins.yaml, or set ${ENV_KEY} in a .env file next to plugins.yaml, or add pluginval to PATH.`,
      `Download pluginval from ${PLUGINVAL_RELEASES_URL}.`
    ].join(' ')
  }
}

/**
 * Finds the pluginval executable. Order (first hit wins): manifest path, PLUGINVAL_PATH (process env, then
 * `.env`), a `pluginval` on PATH, standard Windows install folders. An explicitly configured path that is
 * unusable is an error and never falls through. Every candidate must be an existing regular file, not a link.
 * Never throws.
 */
export async function locatePluginval(manifestPath: string | undefined, ports: LocatorPorts): Promise<LocateResult> {
  const { env, platform } = ports

  if (manifestPath !== undefined) {
    const k = await kindOf(ports, manifestPath)
    if (k === 'file') return { ok: true, path: manifestPath, source: 'manifest' }
    return {
      ok: false,
      code: 'pluginval-explicit-missing',
      error: `pluginval not usable: validate.pluginval in plugins.yaml points to ${manifestPath}, which ${describeKind(k)}. Fix or remove validate.pluginval.`
    }
  }

  let configured: { value: string; label: string } | null = null
  const fromEnv = getEnv(env, ENV_KEY, platform)?.trim()
  if (fromEnv) configured = { value: fromEnv, label: `${ENV_KEY} environment variable` }
  else {
    let text: string | null = null
    try {
      text = await ports.readEnvFile()
    } catch {
      text = null
    }
    const fromFile = text === null ? undefined : parseDotEnv(text)[ENV_KEY]?.trim()
    if (fromFile) configured = { value: fromFile, label: `${ENV_KEY} in the .env file next to plugins.yaml` }
  }
  if (configured) {
    const source: PluginvalSource = configured.label.includes('.env') ? '.env' : 'env'
    if (!isAbs(configured.value, platform)) {
      return { ok: false, code: 'pluginval-env-invalid', error: `pluginval not usable: ${configured.label} must be an absolute path, got "${configured.value}".` }
    }
    const k = await kindOf(ports, configured.value)
    if (k === 'file') return { ok: true, path: configured.value, source }
    return { ok: false, code: 'pluginval-env-invalid', error: `pluginval not usable: ${configured.label} points to ${configured.value}, which ${describeKind(k)}.` }
  }

  const exts = pathExts(env, platform)
  const sep = platform === 'win32' ? ';' : ':'
  for (const raw of (getEnv(env, 'PATH', platform) ?? '').split(sep)) {
    const dir = raw.trim().replace(/^"(.*)"$/, '$1')
    if (dir === '' || !isAbs(dir, platform)) continue
    for (const ext of exts) {
      const candidate = joinPath(dir, `pluginval${ext}`)
      if ((await kindOf(ports, candidate)) === 'file') return { ok: true, path: candidate, source: 'PATH' }
    }
  }

  if (platform === 'win32') {
    const bases: [string | undefined, string[]][] = [
      [getEnv(env, 'ProgramFiles', platform), ['pluginval', 'pluginval.exe']],
      [getEnv(env, 'ProgramFiles(x86)', platform), ['pluginval', 'pluginval.exe']],
      [getEnv(env, 'LOCALAPPDATA', platform), ['Programs', 'pluginval', 'pluginval.exe']]
    ]
    for (const [base, rest] of bases) {
      if (!base || !isAbs(base, platform)) continue
      const candidate = joinPath(base, ...rest)
      if ((await kindOf(ports, candidate)) === 'file') return { ok: true, path: candidate, source: 'standard-folder' }
    }
  }

  return notFound(platform)
}
