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
/** Set only for root sessions: the id of the blank conversation to open, so it can be handed over later. */
export const SESSION_ID_ENV = 'ALTER_SESSION_ID'

// Fixed script (no interpolation). Windows PowerShell 5.1 mangles embedded
// double quotes when passing args to native commands, so escape them there.
// Without a task the latest conversation of the folder is resumed. `claude --continue`
// exits with code 1 within about a second ("No conversation found to continue") when there
// is nothing to resume; only that quick failure falls back to a plain `claude`, so a normal
// exit of a resumed session (code 0) or a long session never launches a second agent.
const SCRIPT = [
  '$t = $env:ALTER_TASK',
  'if ($t) {',
  "  if ($PSVersionTable.PSVersion.Major -lt 7) { $t = $t -replace '\"', '\\\"' }",
  '  claude $t',
  '} elseif ($env:ALTER_SESSION_ID) {',
  '  claude --session-id $env:ALTER_SESSION_ID',
  '} else {',
  '  $sw = [System.Diagnostics.Stopwatch]::StartNew()',
  '  claude --continue',
  '  if ($LASTEXITCODE -ne 0 -and $sw.Elapsed.TotalSeconds -lt 10) { claude }',
  '}'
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
  for (const [k, v] of Object.entries(baseEnv)) {
    if (v !== undefined && k !== TASK_ENV && k !== SESSION_ID_ENV) env[k] = v
  }
  if (task !== undefined) env[TASK_ENV] = task
  return {
    file: shell,
    args: ['-NoLogo', '-NoExit', '-EncodedCommand', encodePowerShell(SCRIPT)],
    env
  }
}

/** A blank conversation with a known id; never resumes an older one. */
export function buildRootAgentPlan(sessionUuid: string, baseEnv: NodeJS.ProcessEnv, shell?: string): SpawnPlan {
  const plan = buildAgentPlan(undefined, baseEnv, shell)
  plan.env[SESSION_ID_ENV] = sessionUuid
  return plan
}

export const AGENT_SCRIPT = SCRIPT
