import { desktopCapturer, type NativeImage } from 'electron'
import { execFile } from 'node:child_process'
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { fitWidth, isBlankBitmap, parseWindowProbe, readStoredScreenshot, type CaptureImageOptions, type RunCaptureDeps, type ScreenshotResult, type WindowProbe } from '../core/screenshot'
import { screenshotFilePath } from './screenshotPath'

/** Thin Electron/OS adapters for the screenshot pipeline; the logic lives in src/core/screenshot.ts. Not unit-testable headlessly. */

export const CAPTURE_OPTIONS: CaptureImageOptions = { settleMs: 1500, retryDelayMs: 600, maxAttempts: 4 }
const CAPTURE_SIZE = { width: 1280, height: 800 }
const STORED_MAX_WIDTH = 640
/** Hard stop for the PowerShell helper (its own deadline is 20 s). */
const PROBE_TIMEOUT_MS = 25_000

/**
 * Fixed script: no value is ever interpolated into it. The pid arrives in ALTER_CAPTURE_PID and is
 * re-validated as a positive integer. Polls until the process has a main window (20 s, 500 ms steps).
 * Exit codes: 2 bad pid, 3 process exited, 4 timeout.
 */
const PROBE_SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  '$procId = 0',
  'if (-not [int]::TryParse($env:ALTER_CAPTURE_PID, [ref]$procId) -or $procId -le 0) { exit 2 }',
  '$deadline = (Get-Date).AddSeconds(20)',
  'while ((Get-Date) -lt $deadline) {',
  '  $p = Get-Process -Id $procId -ErrorAction SilentlyContinue',
  '  if ($null -eq $p) { exit 3 }',
  '  if ($p.MainWindowHandle -ne 0) {',
  '    @{ hwnd = [int64]$p.MainWindowHandle; title = $p.MainWindowTitle } | ConvertTo-Json -Compress',
  '    exit 0',
  '  }',
  '  Start-Sleep -Milliseconds 500',
  '}',
  'exit 4'
].join('\n')

export function findWindowForPid(pid: number, signal: AbortSignal): Promise<WindowProbe | null> {
  return new Promise((resolve) => {
    if (!Number.isSafeInteger(pid) || pid <= 0) return resolve(null)
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', PROBE_SCRIPT],
      { windowsHide: true, timeout: PROBE_TIMEOUT_MS, signal, env: { ...process.env, ALTER_CAPTURE_PID: String(pid) } },
      (err, stdout) => resolve(err ? null : parseWindowProbe(String(stdout)))
    )
  })
}

/** Lists window sources; the core keeps only the exact match, everything else is dropped by the caller's scope. */
export async function listWindowSources(): Promise<Array<{ id: string; image: NativeImage }>> {
  const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: CAPTURE_SIZE, fetchWindowIcons: false })
  return sources.map((s) => ({ id: s.id, image: s.thumbnail }))
}

export const isBlankImage = (img: NativeImage): boolean => img.isEmpty() || isBlankBitmap(img.toBitmap())

export async function encodeThumbnail(img: NativeImage): Promise<Uint8Array> {
  const size = fitWidth(img.getSize(), STORED_MAX_WIDTH)
  const out = size.width === img.getSize().width ? img : img.resize({ ...size, quality: 'good' })
  return out.toPNG()
}

export async function saveScreenshot(dir: string, projectId: string, png: Uint8Array): Promise<void> {
  const file = screenshotFilePath(dir, projectId)
  if (!file) throw new Error('invalid project id')
  await mkdir(dirname(file), { recursive: true })
  const tmp = `${file}.tmp`
  await writeFile(tmp, png)
  await rename(tmp, file)
}

export async function readScreenshot(dir: string, projectId: string): Promise<ScreenshotResult> {
  const file = screenshotFilePath(dir, projectId)
  if (!file) return { ok: false, error: 'invalid project id' }
  return readStoredScreenshot({
    stat: async () => {
      try {
        const st = await stat(file)
        return st.isFile() ? { size: st.size, mtimeMs: st.mtimeMs } : null
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null
        throw e
      }
    },
    readFile: () => readFile(file)
  })
}

export function realCaptureDeps(args: {
  dir: string
  signal: AbortSignal
  notify: (projectId: string) => void
}): RunCaptureDeps<NativeImage> {
  return {
    findWindow: (pid) => findWindowForPid(pid, args.signal),
    listSources: listWindowSources,
    isBlank: isBlankImage,
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    isCancelled: () => args.signal.aborted,
    encode: encodeThumbnail,
    save: (id, png) => saveScreenshot(args.dir, id, png),
    notify: args.notify
  }
}

