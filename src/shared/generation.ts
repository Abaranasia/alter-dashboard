/** Monotonic generation counter used to discard async results from superseded requests. */
export function createGeneration(): { next: () => number; peek: () => number; isCurrent: (n: number) => boolean } {
  let current = 0
  return {
    next: () => ++current,
    peek: () => current,
    isCurrent: (n) => n === current
  }
}
