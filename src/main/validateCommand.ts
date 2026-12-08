import { VALIDATE_MARKERS } from './buildCompletion'
import { encodePowerShell, type SpawnPlan } from './terminalCommand'

/**
 * Builds the fixed command for a "Validate plugin" terminal. The plugin path (resolved by main) and the
 * optional pluginval path (manifest) travel only in environment variables; the PowerShell script text is
 * a constant and is never interpolated. pluginval gets an argument array, never a command string.
 * Flags are pluginval's documented CLI: `--strictness-level <1-10>` and `--validate <path>`;
 * the exit code is 0 when every test passed.
 */
export const VALIDATE_ENV = {
  target: 'ALTER_VALIDATE_TARGET',
  pluginval: 'ALTER_PLUGINVAL'
} as const

export const VALIDATE_STRICTNESS = 5

export const VALIDATE_SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  '$target = $env:ALTER_VALIDATE_TARGET',
  '$exe = $env:ALTER_PLUGINVAL',
  '$ok = $false',
  'try {',
  '  if (-not $exe) {',
  '    $cmd = Get-Command pluginval -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1',
  '    if ($cmd) { $exe = $cmd.Source }',
  '  }',
  "  if (-not $exe) { throw 'pluginval not found: add it to PATH or set validate.pluginval in plugins.yaml.' }",
  "  if (-not (Test-Path -LiteralPath $exe -PathType Leaf)) { throw 'pluginval executable not found.' }",
  "  if (-not (Test-Path -LiteralPath $target)) { throw 'Plugin not found.' }",
  `  $pargs = @('--strictness-level', '${VALIDATE_STRICTNESS}', '--validate', $target)`,
  '  Write-Host "Using $exe"',
  '  & $exe @pargs | Out-Host',
  '  $ok = ($LASTEXITCODE -eq 0)',
  '} catch {',
  '  Write-Host "ERROR: $($_.Exception.Message)" -ForegroundColor Red',
  '}',
  "Write-Host ''",
  'if ($ok) {',
  `  Write-Host '${VALIDATE_MARKERS.succeeded}' -ForegroundColor Green`,
  '} else {',
  `  Write-Host '${VALIDATE_MARKERS.failed}' -ForegroundColor Red`,
  '}'
].join('\n')

export function buildValidatePlan(
  pluginPath: string,
  pluginval: string | undefined,
  baseEnv: NodeJS.ProcessEnv,
  shell = 'powershell.exe'
): SpawnPlan {
  const managed: string[] = Object.values(VALIDATE_ENV)
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(baseEnv)) if (v !== undefined && !managed.includes(k)) env[k] = v
  env[VALIDATE_ENV.target] = pluginPath
  if (pluginval !== undefined) env[VALIDATE_ENV.pluginval] = pluginval
  return {
    file: shell,
    args: ['-NoLogo', '-NoExit', '-EncodedCommand', encodePowerShell(VALIDATE_SCRIPT)],
    env
  }
}
