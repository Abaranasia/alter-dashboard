export interface QuitGateDeps {
  hasWork(): boolean
  flush(): Promise<void>
  quit(): void
  /** Upper bound: quitting must never hang on unfinished work. */
  timeoutMs: number
}

/** `before-quit` handler that delays quitting once, until `flush` settles or the timeout passes. */
export function createQuitGate(deps: QuitGateDeps): (event: { preventDefault(): void }) => void {
  let waiting = false
  let released = false
  return (event) => {
    if (released || !deps.hasWork()) return
    event.preventDefault()
    if (waiting) return
    waiting = true
    let timer: NodeJS.Timeout | undefined
    const timeout = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, deps.timeoutMs)
    })
    void Promise.race([deps.flush(), timeout])
      .catch(() => undefined)
      .finally(() => {
        clearTimeout(timer)
        released = true
        deps.quit()
      })
  }
}
