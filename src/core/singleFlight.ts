/**
 * Wraps an async task so overlapping calls share the run already in flight instead of starting another.
 * Once that run settles (resolved or rejected) the next call starts a fresh one.
 */
export function singleFlight<T>(task: () => Promise<T>): () => Promise<T> {
  let inFlight: Promise<T> | null = null
  return () => {
    if (inFlight === null) {
      inFlight = task().finally(() => {
        inFlight = null
      })
    }
    return inFlight
  }
}
