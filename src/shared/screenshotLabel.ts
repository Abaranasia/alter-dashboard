export const NO_SCREENSHOT_TEXT = 'No screenshot yet — launch the standalone to capture one'

/** Alt text and tooltip for a stored screenshot. `format` is injectable for tests. */
export function describeScreenshot(
  projectName: string,
  capturedAt: string,
  format: (d: Date) => string = (d) => d.toLocaleString()
): { alt: string; title: string } {
  const d = new Date(capturedAt)
  const when = Number.isNaN(d.getTime()) ? capturedAt : format(d)
  return { alt: `${projectName} standalone screenshot, captured ${when}`, title: `Captured ${when}` }
}
