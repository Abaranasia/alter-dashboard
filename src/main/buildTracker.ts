export type TryStartResult = { ok: true; sessionId: string } | { ok: false }

const PENDING = Symbol('pending')

/**
 * Tracks the running build session per project so only one build runs at a time.
 * Pure and injectable: it never touches pty or Electron; main wires `release` to pty exit.
 */
export class BuildTracker {
  private readonly byProject = new Map<string, string | typeof PENDING>()

  isRunning(projectId: string): boolean {
    return this.byProject.has(projectId)
  }

  /** Runs startFn unless a build for this project is running. Failures release the slot and rethrow. */
  async tryStart(projectId: string, startFn: () => string | Promise<string>): Promise<TryStartResult> {
    if (this.byProject.has(projectId)) return { ok: false }
    this.byProject.set(projectId, PENDING)
    try {
      const sessionId = await startFn()
      this.byProject.set(projectId, sessionId)
      return { ok: true, sessionId }
    } catch (err) {
      this.byProject.delete(projectId)
      throw err
    }
  }

  /** Frees the project owning this session. Idempotent; unknown or stale ids are ignored. */
  release(sessionId: string): void {
    for (const [projectId, id] of this.byProject) {
      if (id === sessionId) this.byProject.delete(projectId)
    }
  }

  clear(): void {
    this.byProject.clear()
  }
}
