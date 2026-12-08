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

  describe('script branches', () => {
    const [taskBranch = '', noTaskBranch = ''] = AGENT_SCRIPT.split('} else {')

    it('resumes the latest conversation when there is no task', () => {
      expect(noTaskBranch).toContain('claude --continue')
      expect(taskBranch).not.toContain('--continue')
    })

    it('falls back to a plain claude only when the continue attempt fails quickly', () => {
      expect(noTaskBranch).toContain('$LASTEXITCODE -ne 0')
      expect(noTaskBranch).toMatch(/TotalSeconds -lt \d+/)
      const continueAt = noTaskBranch.indexOf('claude --continue')
      const fallbackAt = noTaskBranch.search(/^\s*if \(.*claude \}/m)
      expect(fallbackAt).toBeGreaterThan(continueAt)
      expect(noTaskBranch).toMatch(/\{ claude \}/)
    })

    it('starts fresh with the task (no continue) and keeps the 5.1 quote escaping', () => {
      expect(taskBranch).toContain('claude $t')
      expect(taskBranch).toContain("-replace '\"', '\\\"'")
    })

    it('never interpolates the task into the script text', () => {
      const plan = buildAgentPlan('secret-task-value', {})
      const script = Buffer.from(plan.args[plan.args.length - 1]!, 'base64').toString('utf16le')
      expect(script).toBe(AGENT_SCRIPT)
      expect(script).not.toContain('secret-task-value')
    })
  })
})
