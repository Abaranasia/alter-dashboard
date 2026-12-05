import { describe, expect, it } from 'vitest'
import { AGENT_SCRIPT, buildAgentPlan, encodePowerShell } from '../src/main/terminalCommand'

describe('buildAgentPlan', () => {
  it('uses a fixed script and never embeds the task in the command line', () => {
    const task = 'fix "this"; Remove-Item -Recurse C:\\'
    const plan = buildAgentPlan(task, { PATH: 'x' })
    expect(plan.file).toBe('powershell.exe')
    expect(plan.args.join(' ')).not.toContain('Remove-Item')
    expect(plan.args).toContain(encodePowerShell(AGENT_SCRIPT))
    expect(plan.env['ALTER_TASK']).toBe(task)
  })

  it('omits the task variable when none is given and drops inherited ones', () => {
    const plan = buildAgentPlan(undefined, { PATH: 'x', ALTER_TASK: 'stale' })
    expect(plan.env['ALTER_TASK']).toBeUndefined()
    expect(plan.env['PATH']).toBe('x')
  })
})
