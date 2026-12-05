/**
 * Builds the fixed command used for agent terminals. The renderer can never
 * influence the file, cwd or script text; the optional task travels only in an
 * environment variable and is never concatenated into a command line.
 */
export interface SpawnPlan {
  file: string
  args: string[]
  env: Record<string, string>
}

export const TASK_ENV = 'ALTER_TASK'

// Fixed script (no interpolation). Windows PowerShell 5.1 mangles embedded
// double quotes when passing args to native commands, so escape them there.
const SCRIPT = [
  '$t = $env:ALTER_TASK',
  'if ($t) {',
  "  if ($PSVersionTable.PSVersion.Major -lt 7) { $t = $t -replace '\"', '\\\"' }",
  '  claude $t',
  '} else { claude }'
].join('\n')

export function encodePowerShell(script: string): string {
  return Buffer.from(script, 'utf16le').toString('base64')
}

export function buildAgentPlan(
  task: string | undefined,
  baseEnv: NodeJS.ProcessEnv,
  shell = 'powershell.exe'
): SpawnPlan {
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(baseEnv)) if (v !== undefined && k !== TASK_ENV) env[k] = v
  if (task !== undefined) env[TASK_ENV] = task
  return {
    file: shell,
    args: ['-NoLogo', '-NoExit', '-EncodedCommand', encodePowerShell(SCRIPT)],
    env
  }
}

export const AGENT_SCRIPT = SCRIPT
