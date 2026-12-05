import { posix, win32 } from 'node:path'
import { describe, expect, it } from 'vitest'
import { screenshotFilePath } from '../src/main/screenshotPath'

const DIR = 'C:\\Users\\me\\AppData\\Roaming\\Alter\\screenshots'

describe('screenshotFilePath', () => {
  it('builds <dir>/<id>.png for valid ids', () => {
    expect(screenshotFilePath(DIR, 'my-synth', win32)).toBe(`${DIR}\\my-synth.png`)
    expect(screenshotFilePath('/data/screenshots', 'a1', posix)).toBe('/data/screenshots/a1.png')
  })
  it('rejects traversal, separators, drive and stream syntax, empty and overlong ids', () => {
    for (const bad of ['', '..', '../x', '..\\x', 'a/b', 'a\\b', 'a.b', 'C:x', 'a:b', 'A', 'x y', '-x', '.png', 'a\0b', 'a'.repeat(65), '\\\\host\\share']) {
      expect(screenshotFilePath(DIR, bad, win32), JSON.stringify(bad)).toBeNull()
    }
  })
  it('rejects Windows reserved device names', () => {
    for (const bad of ['con', 'prn', 'aux', 'nul', 'com1', 'com9', 'lpt1', 'lpt9']) {
      expect(screenshotFilePath(DIR, bad, win32), bad).toBeNull()
    }
    expect(screenshotFilePath(DIR, 'console', win32)).not.toBeNull()
    expect(screenshotFilePath(DIR, 'com10', win32)).not.toBeNull()
  })
  it('rejects non-string ids', () => {
    expect(screenshotFilePath(DIR, undefined as unknown as string, win32)).toBeNull()
  })
})
