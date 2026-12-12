import { describe, expect, it } from 'vitest'
import { BuildCompletionDetector, BUILD_MARKERS, VALIDATE_MARKERS } from '../src/main/buildCompletion'

const OK = '=== BUILD SUCCEEDED ==='
const FAIL = '=== BUILD FAILED ==='

describe('BuildCompletionDetector', () => {
  it('exposes the markers printed by the build scripts', () => {
    expect(BUILD_MARKERS).toEqual({ succeeded: OK, failed: FAIL })
  })

  it('reports success and failure on a whole marker line', () => {
    expect(new BuildCompletionDetector().feed(`${OK}\r\n`)).toEqual({ ok: true })
    expect(new BuildCompletionDetector().feed(`${FAIL}\r\n`)).toEqual({ ok: false })
  })

  it('returns null for unrelated output', () => {
    const d = new BuildCompletionDetector()
    expect(d.feed('Compiling...\r\nwarning C4100\r\n')).toBeNull()
  })

  it('handles a marker split across chunks, at any split point', () => {
    const text = `noise\r\n${OK}\r\n`
    for (let i = 1; i < text.length; i++) {
      const d = new BuildCompletionDetector()
      const first = d.feed(text.slice(0, i))
      const second = d.feed(text.slice(i))
      expect([first, second].filter((r) => r !== null)).toEqual([{ ok: true }])
    }
  })

  it('ignores ANSI colour sequences around the marker, even when split', () => {
    const text = `\x1b[32m${OK}\x1b[0m\r\n`
    expect(new BuildCompletionDetector().feed(text)).toEqual({ ok: true })
    for (let i = 1; i < text.length; i++) {
      const d = new BuildCompletionDetector()
      const rs = [d.feed(text.slice(0, i)), d.feed(text.slice(i))].filter((r) => r !== null)
      expect(rs).toEqual([{ ok: true }])
    }
  })

  it('accepts LF, CRLF and a bare CR line ending', () => {
    expect(new BuildCompletionDetector().feed(`${FAIL}\n`)).toEqual({ ok: false })
    expect(new BuildCompletionDetector().feed(`${FAIL}\r\n`)).toEqual({ ok: false })
    expect(new BuildCompletionDetector().feed(`${FAIL}\r`)).toEqual({ ok: false })
  })

  it('does not complete until the line ends', () => {
    const d = new BuildCompletionDetector()
    expect(d.feed(OK)).toBeNull()
    expect(d.feed('\r\n')).toEqual({ ok: true })
  })

  it('requires the marker to be the whole line (no echo of script source or prose)', () => {
    const d = new BuildCompletionDetector()
    expect(d.feed(`  Write-Host '${OK}' -ForegroundColor Green\r\n`)).toBeNull()
    expect(d.feed(`echo ${FAIL} is printed on failure\r\n`)).toBeNull()
    expect(d.feed(`prefix ${OK}\r\n${OK} suffix\r\n`)).toBeNull()
  })

  it('tolerates surrounding whitespace on the marker line', () => {
    expect(new BuildCompletionDetector().feed(`  ${OK}  \r\n`)).toEqual({ ok: true })
  })

  it('reports completion exactly once', () => {
    const d = new BuildCompletionDetector()
    expect(d.feed(`${OK}\r\n`)).toEqual({ ok: true })
    expect(d.feed(`${FAIL}\r\n`)).toBeNull()
    expect(d.feed(`${OK}\r\n`)).toBeNull()
  })

  it('uses the first marker when both arrive in one chunk', () => {
    expect(new BuildCompletionDetector().feed(`${FAIL}\r\n${OK}\r\n`)).toEqual({ ok: false })
  })

  it('bounds memory on a huge unterminated line and does not false-match its tail', () => {
    const d = new BuildCompletionDetector()
    for (let i = 0; i < 1000; i++) d.feed('x'.repeat(1000))
    expect(d.bufferedLength).toBeLessThanOrEqual(256)
    // The overlong line ends here; its tail looking like a marker must not count.
    expect(d.feed(`${OK}\r\n`)).toBeNull()
    // The next line is evaluated normally.
    expect(d.feed(`${OK}\r\n`)).toEqual({ ok: true })
  })

  it('keeps only a bounded tail across many short lines', () => {
    const d = new BuildCompletionDetector()
    for (let i = 0; i < 5000; i++) d.feed(`line ${i}\r\n`)
    expect(d.bufferedLength).toBeLessThanOrEqual(256)
    expect(d.feed(`${FAIL}\r\n`)).toEqual({ ok: false })
  })
})

describe('BuildCompletionDetector with validation markers', () => {
  it('maps passed/failed lines to ok and ignores build markers', () => {
    expect(VALIDATE_MARKERS).toEqual({ succeeded: '=== VALIDATION PASSED ===', failed: '=== VALIDATION FAILED ===' })
    expect(new BuildCompletionDetector(VALIDATE_MARKERS).feed('=== VALIDATION PASSED ===\n')).toEqual({ ok: true })
    expect(new BuildCompletionDetector(VALIDATE_MARKERS).feed('=== VALIDATION FAILED ===\n')).toEqual({ ok: false })
    expect(new BuildCompletionDetector(VALIDATE_MARKERS).feed('=== BUILD SUCCEEDED ===\n')).toBeNull()
    expect(new BuildCompletionDetector().feed('=== VALIDATION PASSED ===\n')).toBeNull()
  })
})
