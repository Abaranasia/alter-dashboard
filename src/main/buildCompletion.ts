/** Final lines printed by the build scripts in buildCommand.ts. */
export const BUILD_MARKERS = {
  succeeded: '=== BUILD SUCCEEDED ===',
  failed: '=== BUILD FAILED ==='
} as const

/** Final lines printed by the validate script in validateCommand.ts (same detector, different markers). */
export const VALIDATE_MARKERS = {
  succeeded: '=== VALIDATION PASSED ===',
  failed: '=== VALIDATION FAILED ==='
} as const

export interface CompletionMarkers {
  readonly succeeded: string
  readonly failed: string
}

export type BuildCompletion = { ok: boolean }

/** Maximum characters kept from an unterminated line. */
const MAX_BUFFER = 256

// CSI sequences (colours, cursor movement) and OSC sequences (window title), ST = BEL or ESC \.
// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g

/**
 * Watches the pty output of one build session and reports completion exactly once.
 *
 * The marker must be a WHOLE line (ANSI sequences and surrounding whitespace ignored), so a
 * line that merely contains it (e.g. an echo of script source such as
 * `Write-Host '=== BUILD FAILED ==='`) never counts. A line only counts once its terminator
 * (LF, CRLF or CR) has arrived. Only the unterminated tail (<= 256 chars) is retained; an
 * overlong line is discarded up to its terminator so its tail cannot be mistaken for a marker.
 */
export class BuildCompletionDetector {
  private partial = ''
  private skipLine = false
  private done = false

  constructor(private readonly markers: CompletionMarkers = BUILD_MARKERS) {}

  /** Current retained characters (for tests and memory bounds). */
  get bufferedLength(): number {
    return this.partial.length
  }

  feed(chunk: string): BuildCompletion | null {
    if (this.done) return null
    const parts = (this.partial + chunk).replace(ANSI, '').split(/\r\n|\r|\n/)
    this.partial = parts.pop() ?? ''
    for (const line of parts) {
      if (this.skipLine) {
        this.skipLine = false
        continue
      }
      const text = line.trim()
      if (text === this.markers.succeeded || text === this.markers.failed) {
        this.done = true
        this.partial = ''
        return { ok: text === this.markers.succeeded }
      }
    }
    if (this.partial.length > MAX_BUFFER) {
      this.partial = ''
      this.skipLine = true
    }
    return null
  }
}
