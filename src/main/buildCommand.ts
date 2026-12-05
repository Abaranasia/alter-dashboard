import nodePath from 'node:path'
import type { BuildSpec } from '../core/manifest'
import { BUILD_MARKERS } from './buildCompletion'
import { encodePowerShell, type SpawnPlan } from './terminalCommand'

type PlatformPath = typeof nodePath

/**
 * Builds the fixed command for a "Build standalone" terminal. Manifest values (file, config,
 * target) travel only in environment variables; the PowerShell script text is a constant per
 * tool and is never interpolated. The cwd is the project root, chosen by main.
 */
export const BUILD_ENV = {
  file: 'ALTER_BUILD_FILE',
  config: 'ALTER_BUILD_CONFIG',
  target: 'ALTER_BUILD_TARGET'
} as const

const PRELUDE = [
  "$ErrorActionPreference = 'Stop'",
  '$file = Join-Path (Get-Location).Path $env:ALTER_BUILD_FILE',
  '$cfg = $env:ALTER_BUILD_CONFIG',
  '$tgt = $env:ALTER_BUILD_TARGET',
  '$ok = $false'
]

const EPILOGUE = [
  "Write-Host ''",
  'if ($ok) {',
  `  Write-Host '${BUILD_MARKERS.succeeded}' -ForegroundColor Green`,
  '} else {',
  `  Write-Host '${BUILD_MARKERS.failed}' -ForegroundColor Red`,
  '}'
]

export const MSBUILD_SCRIPT = [
  ...PRELUDE,
  'try {',
  '  $msb = $null',
  "  $vswhere = 'C:\\Program Files (x86)\\Microsoft Visual Studio\\Installer\\vswhere.exe'",
  '  if (Test-Path -LiteralPath $vswhere) {',
  "    $found = & $vswhere -latest -products * -requires Microsoft.Component.MSBuild -find 'MSBuild\\**\\Bin\\MSBuild.exe' | Select-Object -First 1",
  '    if ($found) { $msb = $found }',
  '  }',
  '  if (-not $msb) {',
  "    $cmd = Get-Command msbuild -ErrorAction SilentlyContinue | Select-Object -First 1",
  '    if ($cmd) { $msb = $cmd.Source }',
  '  }',
  "  if (-not $msb) { throw 'MSBuild not found: install Visual Studio (MSBuild component) or add msbuild to PATH.' }",
  "  if (-not (Test-Path -LiteralPath $file -PathType Leaf)) { throw 'Solution file not found in the project.' }",
  "  $margs = @($file, '/m', \"/p:Configuration=$cfg\", '/p:Platform=x64')",
  '  if ($tgt) { $margs += "/t:$tgt" }',
  '  Write-Host "Using $msb"',
  '  & $msb @margs',
  '  $ok = ($LASTEXITCODE -eq 0)',
  '} catch {',
  '  Write-Host "ERROR: $($_.Exception.Message)" -ForegroundColor Red',
  '}',
  ...EPILOGUE
].join('\n')

export const CMAKE_SCRIPT = [
  ...PRELUDE,
  'try {',
  '  $cm = $null',
  '  $cmd = Get-Command cmake -ErrorAction SilentlyContinue | Select-Object -First 1',
  '  if ($cmd) { $cm = $cmd.Source }',
  "  elseif (Test-Path -LiteralPath 'C:\\Program Files\\CMake\\bin\\cmake.exe') { $cm = 'C:\\Program Files\\CMake\\bin\\cmake.exe' }",
  "  if (-not $cm) { throw 'cmake not found: install CMake or add it to PATH.' }",
  "  if (-not (Test-Path -LiteralPath $file)) { throw 'Build directory not found in the project.' }",
  "  $cargs = @('--build', $file, '--config', $cfg)",
  "  if ($tgt) { $cargs += @('--target', $tgt) }",
  '  Write-Host "Using $cm"',
  '  & $cm @cargs',
  '  $ok = ($LASTEXITCODE -eq 0)',
  '} catch {',
  '  Write-Host "ERROR: $($_.Exception.Message)" -ForegroundColor Red',
  '}',
  ...EPILOGUE
].join('\n')

const SCRIPTS = { msbuild: MSBUILD_SCRIPT, cmake: CMAKE_SCRIPT } as const

export function buildBuildPlan(build: BuildSpec, baseEnv: NodeJS.ProcessEnv, shell = 'powershell.exe'): SpawnPlan {
  const managed: string[] = Object.values(BUILD_ENV)
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(baseEnv)) if (v !== undefined && !managed.includes(k)) env[k] = v
  env[BUILD_ENV.file] = build.file
  env[BUILD_ENV.config] = build.config
  if (build.target !== undefined) env[BUILD_ENV.target] = build.target
  return {
    file: shell,
    args: ['-NoLogo', '-NoExit', '-EncodedCommand', encodePowerShell(SCRIPTS[build.tool])],
    env
  }
}

/** True when `target` is `root` itself or lies below it (lexical; callers realpath first). */
export function isInside(root: string, target: string, path: PlatformPath = nodePath): boolean {
  const rel = path.relative(path.resolve(root), path.resolve(target))
  return rel === '' || (!/^\.\.([\\/]|$)/.test(rel) && !path.isAbsolute(rel))
}

export interface BuildTargetDeps {
  path?: PlatformPath
  exists(path: string): Promise<boolean>
  realpath(path: string): Promise<string>
}

/** Resolves the manifest-relative build file and checks it exists and stays inside the project (symlinks included). */
export async function checkBuildTarget(
  root: string,
  relFile: string,
  deps: BuildTargetDeps
): Promise<{ ok: true } | { ok: false; error: string }> {
  const path = deps.path ?? nodePath
  const target = path.resolve(root, relFile)
  if (!isInside(root, target, path)) return { ok: false, error: `Build file escapes the project: ${relFile}` }
  if (!(await deps.exists(target))) return { ok: false, error: `Build file not found in the project: ${relFile}` }
  try {
    const [realRoot, realTarget] = await Promise.all([deps.realpath(root), deps.realpath(target)])
    if (!isInside(realRoot, realTarget, path)) return { ok: false, error: `Build file escapes the project: ${relFile}` }
  } catch {
    return { ok: false, error: `Build file cannot be resolved: ${relFile}` }
  }
  return { ok: true }
}
