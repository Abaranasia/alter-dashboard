import { describe, expect, it, vi } from 'vitest'
import {
  CaptureGate,
  captureWindowImage,
  fitWidth,
  isBlankBitmap,
  parseWindowProbe,
  pickWindowSource,
  readStoredScreenshot,
  runScreenshotCapture,
  type CaptureImageDeps,
  type CaptureSource
} from '../src/core/screenshot'

const src = (id: string, image = 'img'): CaptureSource<string> => ({ id, image })

describe('parseWindowProbe', () => {
  it('parses the script JSON', () => {
    expect(parseWindowProbe('{"hwnd":197656,"title":"My Synth"}\r\n')).toEqual({ hwnd: 197656, title: 'My Synth' })
  })
  it('rejects empty, malformed, zero, negative, fractional and non-numeric handles', () => {
    for (const bad of ['', 'nope', '{}', '{"hwnd":0,"title":"x"}', '{"hwnd":-4,"title":"x"}', '{"hwnd":1.5,"title":"x"}', '{"hwnd":"12","title":"x"}', '{"hwnd":1e300,"title":"x"}', '[1]', 'null']) {
      expect(parseWindowProbe(bad), bad).toBeNull()
    }
  })
  it('tolerates a missing title', () => {
    expect(parseWindowProbe('{"hwnd":7}')).toEqual({ hwnd: 7, title: '' })
  })
})

describe('pickWindowSource', () => {
  it('matches the exact hwnd', () => {
    expect(pickWindowSource([src('window:100:0'), src('window:200:0', 'mine'), src('window:300:0')], 200)?.image).toBe('mine')
  })
  it('does not match by prefix or suffix of the number', () => {
    expect(pickWindowSource([src('window:2000:0'), src('window:20:0'), src('window:1200:0')], 200)).toBeNull()
  })
  it('returns null when nothing matches or the list is empty', () => {
    expect(pickWindowSource([src('window:1:0')], 2)).toBeNull()
    expect(pickWindowSource([], 2)).toBeNull()
  })
  it('never matches hwnd zero or invalid hwnds', () => {
    expect(pickWindowSource([src('window:0:0')], 0)).toBeNull()
    expect(pickWindowSource([src('window:5:0')], -5)).toBeNull()
    expect(pickWindowSource([src('window:5:0')], Number.NaN)).toBeNull()
  })
  it('ignores malformed ids and screen sources', () => {
    const list = [src('screen:0:0'), src('window:abc:0'), src('window:200'), src('window:200:x'), src('xwindow:200:0'), src('window:0200:0'), src('window:200:0:1'), src('')]
    expect(pickWindowSource(list, 200)).toBeNull()
  })
  it('takes the first of several sources with the same hwnd', () => {
    expect(pickWindowSource([src('window:200:0', 'a'), src('window:200:1', 'b')], 200)?.image).toBe('a')
  })
})

describe('isBlankBitmap', () => {
  const px = (b: number, g: number, r: number, a: number, n = 16): Uint8Array => Uint8Array.from({ length: n * 4 }, (_, i) => [b, g, r, a][i % 4]!)
  it('treats empty and fully transparent buffers as blank', () => {
    expect(isBlankBitmap(new Uint8Array(0))).toBe(true)
    expect(isBlankBitmap(px(10, 20, 30, 0))).toBe(true)
  })
  it('treats opaque all-black as blank (unpainted window)', () => {
    expect(isBlankBitmap(px(0, 0, 0, 255))).toBe(true)
    expect(isBlankBitmap(px(0, 0, 0, 0))).toBe(true)
  })
  it('accepts an image with any visible non-black pixel', () => {
    expect(isBlankBitmap(px(10, 20, 30, 255))).toBe(false)
    expect(isBlankBitmap(px(255, 255, 255, 255))).toBe(false)
    const mostlyBlack = px(0, 0, 0, 255, 100_000)
    mostlyBlack.set([0, 0, 200, 255], 4 * 99_999)
    expect(isBlankBitmap(mostlyBlack)).toBe(false)
  })
  it('does not treat a trailing partial pixel as content', () => {
    const b = new Uint8Array(6)
    b.set([0, 0, 0, 255, 9, 9])
    expect(isBlankBitmap(b)).toBe(true)
  })
})

describe('fitWidth', () => {
  it('keeps small images unchanged', () => {
    expect(fitWidth({ width: 400, height: 300 }, 640)).toEqual({ width: 400, height: 300 })
    expect(fitWidth({ width: 640, height: 400 }, 640)).toEqual({ width: 640, height: 400 })
  })
  it('downscales wide images keeping the aspect ratio', () => {
    expect(fitWidth({ width: 1280, height: 800 }, 640)).toEqual({ width: 640, height: 400 })
    expect(fitWidth({ width: 1000, height: 333 }, 640)).toEqual({ width: 640, height: 213 })
  })
  it('never yields a zero side', () => {
    expect(fitWidth({ width: 10000, height: 1 }, 640)).toEqual({ width: 640, height: 1 })
  })
})

describe('captureWindowImage', () => {
  const opts = { settleMs: 1500, retryDelayMs: 400, maxAttempts: 3 }
  const make = (lists: Array<CaptureSource<string>[] | Error>, blank: (i: string) => boolean = () => false, cancelled: () => boolean = () => false) => {
    const sleeps: number[] = []
    let n = 0
    const listSources = vi.fn(async () => {
      const next = lists[Math.min(n++, lists.length - 1)]!
      if (next instanceof Error) throw next
      return next
    })
    const deps: CaptureImageDeps<string> = { listSources, isBlank: blank, sleep: async (ms) => void sleeps.push(ms), isCancelled: cancelled }
    return { deps, sleeps, listSources }
  }

  it('waits the settle delay once, then returns the matching image', async () => {
    const { deps, sleeps } = make([[src('window:9:0', 'ok')]])
    expect(await captureWindowImage(9, deps, opts)).toEqual({ ok: true, image: 'ok' })
    expect(sleeps).toEqual([1500])
  })
  it('retries with a delay while the source is not listed yet', async () => {
    const { deps, sleeps, listSources } = make([[], [src('window:1:0')], [src('window:9:0', 'late')]])
    expect(await captureWindowImage(9, deps, opts)).toEqual({ ok: true, image: 'late' })
    expect(sleeps).toEqual([1500, 400, 400])
    expect(listSources).toHaveBeenCalledTimes(3)
  })
  it('gives up with not-found after maxAttempts', async () => {
    const { deps, sleeps, listSources } = make([[]])
    expect(await captureWindowImage(9, deps, opts)).toEqual({ ok: false, reason: 'not-found' })
    expect(listSources).toHaveBeenCalledTimes(3)
    expect(sleeps).toEqual([1500, 400, 400])
  })
  it('retries a blank image and accepts the next painted one', async () => {
    const { deps } = make([[src('window:9:0', 'blank')], [src('window:9:0', 'painted')]], (i) => i === 'blank')
    expect(await captureWindowImage(9, deps, opts)).toEqual({ ok: true, image: 'painted' })
  })
  it('fails with blank when every attempt is blank', async () => {
    const { deps } = make([[src('window:9:0', 'blank')]], () => true)
    expect(await captureWindowImage(9, deps, opts)).toEqual({ ok: false, reason: 'blank' })
  })
  it('reports a listing error instead of throwing and keeps retrying', async () => {
    const { deps } = make([new Error('C:\\secret\\path failed'), [src('window:9:0', 'ok')]])
    expect(await captureWindowImage(9, deps, opts)).toEqual({ ok: true, image: 'ok' })
    const failing = make([new Error('boom')])
    expect(await captureWindowImage(9, failing.deps, opts)).toEqual({ ok: false, reason: 'error' })
  })
  it('does nothing when already cancelled', async () => {
    const { deps, listSources } = make([[src('window:9:0')]], () => false, () => true)
    expect(await captureWindowImage(9, deps, opts)).toEqual({ ok: false, reason: 'cancelled' })
    expect(listSources).not.toHaveBeenCalled()
  })
  it('stops when cancelled during the settle delay', async () => {
    let cancelled = false
    const { deps, listSources } = make([[src('window:9:0')]], () => false, () => cancelled)
    deps.sleep = async () => {
      cancelled = true
    }
    expect(await captureWindowImage(9, deps, opts)).toEqual({ ok: false, reason: 'cancelled' })
    expect(listSources).not.toHaveBeenCalled()
  })
  it('rejects hwnd zero without listing windows', async () => {
    const { deps, listSources } = make([[src('window:0:0')]])
    expect(await captureWindowImage(0, deps, opts)).toEqual({ ok: false, reason: 'not-found' })
    expect(listSources).not.toHaveBeenCalled()
  })
})

describe('runScreenshotCapture', () => {
  const copts = { settleMs: 0, retryDelayMs: 0, maxAttempts: 1 }
  const make = (over: Partial<Parameters<typeof runScreenshotCapture<string>>[2]> = {}) => {
    const saved: Array<[string, Uint8Array]> = []
    const notified: string[] = []
    const deps = {
      findWindow: vi.fn(async () => ({ hwnd: 9, title: 't' })),
      listSources: async () => [src('window:9:0', 'img'), src('window:5:0', 'other')],
      isBlank: () => false,
      sleep: async () => {},
      isCancelled: () => false,
      encode: async (i: string) => new TextEncoder().encode(`png:${i}`),
      save: async (id: string, png: Uint8Array) => void saved.push([id, png]),
      notify: (id: string) => void notified.push(id),
      ...over
    }
    return { deps, saved, notified }
  }

  it('finds the window, captures only its image, saves and notifies', async () => {
    const { deps, saved, notified } = make()
    expect(await runScreenshotCapture('synth', 123, deps, copts)).toEqual({ ok: true })
    expect(deps.findWindow).toHaveBeenCalledWith(123)
    expect(saved).toHaveLength(1)
    expect(new TextDecoder().decode(saved[0]![1])).toBe('png:img')
    expect(notified).toEqual(['synth'])
  })
  it('rejects invalid pids without probing', async () => {
    for (const pid of [0, -1, 1.5, Number.NaN, undefined as unknown as number]) {
      const { deps, saved } = make()
      expect(await runScreenshotCapture('synth', pid, deps, copts)).toEqual({ ok: false, reason: 'invalid-pid' })
      expect(deps.findWindow).not.toHaveBeenCalled()
      expect(saved).toEqual([])
    }
  })
  it('keeps the old screenshot (no save) but notifies when no window appears', async () => {
    const { deps, saved, notified } = make({ findWindow: vi.fn(async () => null) })
    expect(await runScreenshotCapture('synth', 5, deps, copts)).toEqual({ ok: false, reason: 'no-window' })
    expect(saved).toEqual([])
    expect(notified).toEqual(['synth'])
  })
  it('maps capture failures and never saves', async () => {
    const { deps, saved } = make({ listSources: async () => [] })
    expect(await runScreenshotCapture('synth', 5, deps, copts)).toEqual({ ok: false, reason: 'not-found' })
    expect(saved).toEqual([])
  })
  it('never throws when a port throws', async () => {
    for (const over of [
      { findWindow: async () => { throw new Error('ps died') } },
      { encode: async () => { throw new Error('bad image') } },
      { save: async () => { throw new Error('disk full') } }
    ]) {
      const { deps, notified } = make(over)
      const r = await runScreenshotCapture('synth', 5, deps, copts)
      expect(r.ok).toBe(false)
      expect(notified).toEqual(['synth'])
    }
  })
  it('does not save or notify when cancelled (app quitting)', async () => {
    let cancelled = false
    const { deps, saved, notified } = make({
      findWindow: vi.fn(async () => {
        cancelled = true
        return { hwnd: 9, title: 't' }
      }),
      isCancelled: () => cancelled
    })
    expect(await runScreenshotCapture('synth', 5, deps, copts)).toEqual({ ok: false, reason: 'cancelled' })
    expect(saved).toEqual([])
    expect(notified).toEqual([])
  })
  it('does not save a captured image if cancelled while encoding', async () => {
    let cancelled = false
    const { deps, saved, notified } = make({
      encode: async () => {
        cancelled = true
        return new Uint8Array([1])
      },
      isCancelled: () => cancelled
    })
    expect(await runScreenshotCapture('synth', 5, deps, copts)).toEqual({ ok: false, reason: 'cancelled' })
    expect(saved).toEqual([])
    expect(notified).toEqual([])
  })
})

describe('CaptureGate', () => {
  it('allows one task per project at a time and releases afterwards', async () => {
    const gate = new CaptureGate()
    let release!: () => void
    const first = gate.tryRun('a', () => new Promise<void>((r) => (release = r)))
    expect(first).toBe(true)
    expect(gate.tryRun('a', async () => {})).toBe(false)
    expect(gate.tryRun('b', async () => {})).toBe(true)
    release()
    await Promise.resolve()
    await Promise.resolve()
    expect(gate.tryRun('a', async () => {})).toBe(true)
  })
  it('releases the slot when the task rejects or throws synchronously', async () => {
    const gate = new CaptureGate()
    expect(gate.tryRun('a', async () => { throw new Error('x') })).toBe(true)
    await new Promise((r) => setTimeout(r, 0))
    expect(gate.tryRun('a', () => { throw new Error('sync') })).toBe(true)
    expect(gate.tryRun('a', async () => {})).toBe(true)
  })
})

describe('readStoredScreenshot', () => {
  const png = Uint8Array.from([137, 80, 78, 71])
  const ports = (over = {}) => ({
    stat: async () => ({ size: png.length, mtimeMs: Date.UTC(2026, 0, 2, 3, 4, 5) }),
    readFile: async () => png,
    ...over
  })
  it('returns a data URL and the capture time', async () => {
    expect(await readStoredScreenshot(ports())).toEqual({
      ok: true,
      present: true,
      dataUrl: `data:image/png;base64,${Buffer.from(png).toString('base64')}`,
      capturedAt: '2026-01-02T03:04:05.000Z'
    })
  })
  it('reports absent when the file does not exist', async () => {
    expect(await readStoredScreenshot(ports({ stat: async () => null }))).toEqual({ ok: true, present: false })
  })
  it('refuses oversized files', async () => {
    const r = await readStoredScreenshot(ports({ stat: async () => ({ size: 50_000_000, mtimeMs: 1 }) }))
    expect(r).toEqual({ ok: false, error: 'Screenshot file is too large' })
  })
  it('never leaks paths from errors and never throws', async () => {
    const r = await readStoredScreenshot(ports({ readFile: async () => { throw new Error("EPERM: C:\\Users\\me\\AppData\\x.png") } }))
    expect(r).toEqual({ ok: false, error: 'Failed to read screenshot' })
    const s = await readStoredScreenshot(ports({ stat: async () => { throw new Error('C:\\secret') } }))
    expect(s).toEqual({ ok: false, error: 'Failed to read screenshot' })
  })
})
