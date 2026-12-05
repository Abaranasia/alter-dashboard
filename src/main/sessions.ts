import { randomUUID } from 'node:crypto'
import type { IPty } from 'node-pty'
import * as pty from 'node-pty'
import type { SpawnPlan } from './terminalCommand'

export interface SessionSink {
  data(sessionId: string, data: string): void
  exit(sessionId: string, exitCode: number): void
}

/** Owns all pty sessions. Knows nothing about Electron. */
export class PtySessions {
  private readonly sessions = new Map<string, IPty>()

  constructor(private readonly sink: SessionSink) {}

  start(plan: SpawnPlan, cwd: string): string {
    const id = randomUUID()
    const proc = pty.spawn(plan.file, plan.args, {
      name: 'xterm-256color',
      cols: 100,
      rows: 30,
      cwd,
      env: plan.env,
      useConpty: true
    })
    this.sessions.set(id, proc)
    proc.onData((d) => this.sink.data(id, d))
    proc.onExit(({ exitCode }) => {
      this.sessions.delete(id)
      this.sink.exit(id, exitCode)
    })
    return id
  }

  write(id: string, data: string): void {
    this.sessions.get(id)?.write(data)
  }

  resize(id: string, cols: number, rows: number): void {
    try {
      this.sessions.get(id)?.resize(cols, rows)
    } catch {
      /* pty may have just exited */
    }
  }

  kill(id: string): void {
    const p = this.sessions.get(id)
    if (!p) return
    try {
      p.kill()
    } catch {
      /* already gone */
    }
  }

  killAll(): void {
    for (const id of [...this.sessions.keys()]) this.kill(id)
  }

  get size(): number {
    return this.sessions.size
  }
}
