import { describe, expect, it } from 'vitest'
import { NO_SCREENSHOT_TEXT, describeScreenshot } from '../src/shared/screenshotLabel'

describe('describeScreenshot', () => {
  const fmt = (d: Date): string => d.toISOString().slice(0, 10)
  it('includes the project name and capture date in alt and title', () => {
    const r = describeScreenshot('My Synth', '2026-03-04T10:00:00.000Z', fmt)
    expect(r.alt).toBe('My Synth standalone screenshot, captured 2026-03-04')
    expect(r.title).toBe('Captured 2026-03-04')
  })
  it('falls back to the raw text for an invalid date', () => {
    expect(describeScreenshot('X', 'garbage', fmt).alt).toBe('X standalone screenshot, captured garbage')
  })
  it('exposes the placeholder text', () => {
    expect(NO_SCREENSHOT_TEXT).toBe('No screenshot yet \u2014 launch the standalone to capture one')
  })
})
