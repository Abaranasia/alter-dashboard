/** Pure, injectable logic for capturing a launched standalone's window. No electron/node-fs imports. */

export type ScreenshotResult =
  | { ok: true; present: false }
  | { ok: true; present: true; dataUrl: string; capturedAt: string }
  | { ok: false; error: string }

export interface WindowProbe {
  hwnd: number
  title: string
}

/** Parses the fixed PowerShell script's JSON output. Anything unexpected yields null. */
export function parseWindowProbe(stdout: string): WindowProbe | null {
  let v: unknown
  try {
    v = JSON.parse(stdout.trim())
  } catch {
    return null
  }
  if (typeof v !== 'object' || v === null) return null
  const { hwnd, title } = v as { hwnd?: unknown; title?: unknown }
  if (typeof hwnd !== 'number' || !Number.isSafeInteger(hwnd) || hwnd <= 0) return null
  return { hwnd, title: typeof title === 'string' ? title : '' }
}

export interface CaptureSource<T> {
  id: string
  image: T
}

const WINDOW_SOURCE_ID = /^window:(0|[1-9]\d*):\d+$/

/** The source whose id is exactly `window:<hwnd decimal>:<n>`; null if none (or hwnd invalid). */
export function pickWindowSource<T>(sources: readonly CaptureSource<T>[], hwnd: number): CaptureSource<T> | null {
  if (!Number.isSafeInteger(hwnd) || hwnd <= 0) return null
  const want = String(hwnd)
  for (const s of sources) {
    const m = WINDOW_SOURCE_ID.exec(s.id)
    if (m && m[1] === want) return s
  }
  return null
}

/**
 * BGRA bitmap check: blank when empty, fully transparent, or all sampled pixels are black
 * (a window that has not painted yet). Samples at most ~4096 pixels plus the last one.
 */
export function isBlankBitmap(bitmap: Uint8Array): boolean {
  const pixels = Math.floor(bitmap.length / 4)
  if (pixels === 0) return true
  const step = Math.max(1, Math.floor(pixels / 4096))
  const visible = (i: number): boolean => bitmap[i * 4 + 3] !== 0 && (bitmap[i * 4] !== 0 || bitmap[i * 4 + 1] !== 0 || bitmap[i * 4 + 2] !== 0)
  for (let i = 0; i < pixels; i += step) if (visible(i)) return false
  return !visible(pixels - 1)
}

/** Size scaled down (never up) so the width is at most `maxWidth`, keeping the aspect ratio. */
export function fitWidth(size: { width: number; height: number }, maxWidth: number): { width: number; height: number } {
  if (size.width <= maxWidth) return { width: size.width, height: size.height }
  return { width: maxWidth, height: Math.max(1, Math.round((size.height * maxWidth) / size.width)) }
}

export interface CaptureImageDeps<T> {
  listSources(): Promise<CaptureSource<T>[]>
  isBlank(image: T): boolean
  sleep(ms: number): Promise<void>
  isCancelled(): boolean
}
export interface CaptureImageOptions {
  /** Wait once after the window exists so the UI has painted. */
  settleMs: number
  retryDelayMs: number
  maxAttempts: number
}
export type CaptureFailure = 'cancelled' | 'not-found' | 'blank' | 'error'
export type CaptureImageResult<T> = { ok: true; image: T } | { ok: false; reason: CaptureFailure }

/** Settles, then polls for the exact window's image (bounded retries). Other sources are dropped each attempt. Never throws. */
export async function captureWindowImage<T>(hwnd: number, deps: CaptureImageDeps<T>, opts: CaptureImageOptions): Promise<CaptureImageResult<T>> {
  if (!Number.isSafeInteger(hwnd) || hwnd <= 0) return { ok: false, reason: 'not-found' }
  if (deps.isCancelled()) return { ok: false, reason: 'cancelled' }
  try {
    await deps.sleep(opts.settleMs)
  } catch {
    return { ok: false, reason: 'error' }
  }
  let reason: CaptureFailure = 'not-found'
  for (let attempt = 1; attempt <= opts.maxAttempts; attempt++) {
    if (deps.isCancelled()) return { ok: false, reason: 'cancelled' }
    try {
      const match = pickWindowSource(await deps.listSources(), hwnd)
      if (!match) reason = 'not-found'
      else if (deps.isBlank(match.image)) reason = 'blank'
      else return { ok: true, image: match.image }
    } catch {
      reason = 'error'
    }
    if (attempt < opts.maxAttempts) {
      try {
        await deps.sleep(opts.retryDelayMs)
      } catch {
        return { ok: false, reason: 'error' }
      }
    }
  }
  return { ok: false, reason }
}

export interface RunCaptureDeps<T> extends CaptureImageDeps<T> {
  /** Resolves the window of the process we spawned (null when it never showed one). */
  findWindow(pid: number): Promise<WindowProbe | null>
  /** Downscale + PNG-encode. */
  encode(image: T): Promise<Uint8Array>
  save(projectId: string, png: Uint8Array): Promise<void>
  /** Tells the renderer the capture finished (success or failure). */
  notify(projectId: string): void
}
export type CaptureOutcome = { ok: true } | { ok: false; reason: CaptureFailure | 'invalid-pid' | 'no-window' | 'save-failed' }

/** Whole capture pipeline through ports. Never throws; notifies unless cancelled. */
export async function runScreenshotCapture<T>(projectId: string, pid: number, deps: RunCaptureDeps<T>, opts: CaptureImageOptions): Promise<CaptureOutcome> {
  if (!Number.isSafeInteger(pid) || pid <= 0) return { ok: false, reason: 'invalid-pid' }
  const finish = (outcome: CaptureOutcome): CaptureOutcome => {
    if (outcome.ok || outcome.reason !== 'cancelled') {
      try {
        deps.notify(projectId)
      } catch {
        /* renderer gone */
      }
    }
    return outcome
  }
  try {
    const win = await deps.findWindow(pid)
    if (deps.isCancelled()) return finish({ ok: false, reason: 'cancelled' })
    if (!win) return finish({ ok: false, reason: 'no-window' })
    const shot = await captureWindowImage(win.hwnd, deps, opts)
    if (!shot.ok) return finish(shot)
    const png = await deps.encode(shot.image)
    if (deps.isCancelled()) return finish({ ok: false, reason: 'cancelled' })
    try {
      await deps.save(projectId, png)
    } catch {
      return finish({ ok: false, reason: 'save-failed' })
    }
    return finish({ ok: true })
  } catch {
    return finish({ ok: false, reason: 'error' })
  }
}

/** At most one task per key in flight; extra requests are refused. */
export class CaptureGate {
  private readonly active = new Set<string>()

  tryRun(key: string, task: () => Promise<void>): boolean {
    if (this.active.has(key)) return false
    this.active.add(key)
    const release = (): void => void this.active.delete(key)
    try {
      task().then(release, release)
    } catch {
      release()
    }
    return true
  }
}

const MAX_SCREENSHOT_BYTES = 4 * 1024 * 1024

export interface StoredShotPorts {
  /** null when the file does not exist. */
  stat(): Promise<{ size: number; mtimeMs: number } | null>
  readFile(): Promise<Uint8Array>
}

/** Reads the stored PNG as a data URL. Never throws; errors carry no paths. */
export async function readStoredScreenshot(ports: StoredShotPorts): Promise<ScreenshotResult> {
  try {
    const st = await ports.stat()
    if (!st) return { ok: true, present: false }
    if (st.size > MAX_SCREENSHOT_BYTES) return { ok: false, error: 'Screenshot file is too large' }
    const bytes = await ports.readFile()
    return {
      ok: true,
      present: true,
      dataUrl: `data:image/png;base64,${Buffer.from(bytes).toString('base64')}`,
      capturedAt: new Date(st.mtimeMs).toISOString()
    }
  } catch {
    return { ok: false, error: 'Failed to read screenshot' }
  }
}
