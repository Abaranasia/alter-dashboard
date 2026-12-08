import { BUILD_MARKERS, BuildCompletionDetector, type BuildCompletion, type CompletionMarkers } from './buildCompletion'
import { BuildTracker, type TryStartResult } from './buildTracker'

/**
 * Main-side authority for "a build is running": the per-project tracker plus one completion
 * detector per live build session. Every release path goes through end()/endAll().
 */
export class BuildGuard {
  private readonly tracker = new BuildTracker()
  private readonly detectors = new Map<string, BuildCompletionDetector>()

  /** Builds use the build markers; validations use a sibling guard with VALIDATE_MARKERS. */
  constructor(private readonly markers: CompletionMarkers = BUILD_MARKERS) {}

  isRunning(projectId: string): boolean {
    return this.tracker.isRunning(projectId)
  }

  tryStart(projectId: string, startFn: () => string | Promise<string>): Promise<TryStartResult> {
    return this.tracker.tryStart(projectId, async () => {
      const id = await startFn()
      this.detectors.set(id, new BuildCompletionDetector(this.markers))
      return id
    })
  }

  /** Feeds pty output; on the final marker frees the slot (the pty stays open) and reports it once. */
  feed(sessionId: string, data: string): BuildCompletion | null {
    const done = this.detectors.get(sessionId)?.feed(data) ?? null
    if (done) this.end(sessionId)
    return done
  }

  /** Drops the detector and frees the slot of this session. Idempotent. */
  end(sessionId: string): void {
    this.detectors.delete(sessionId)
    this.tracker.release(sessionId)
  }

  endAll(): void {
    this.detectors.clear()
    this.tracker.clear()
  }
}

/** Kills every pty and clears all build state; used when the renderer can no longer show them. */
export function teardownSessions(sessions: { killAll(): void }, builds: Pick<BuildGuard, 'endAll'>): void {
  sessions.killAll()
  builds.endAll()
}
