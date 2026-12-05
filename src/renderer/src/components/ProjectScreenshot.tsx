import { useEffect, useState } from 'react'
import type { ScreenshotResult } from '../../../shared/ipc'
import { NO_SCREENSHOT_TEXT, describeScreenshot } from '../../../shared/screenshotLabel'

/** Fixed 16:10 box (same on every card). Re-reads on mount, refresh and when main reports a finished capture. */
export function ProjectScreenshot(props: { projectId: string; projectName: string; refreshToken: number }) {
  const [shot, setShot] = useState<ScreenshotResult | null>(null)
  const [version, setVersion] = useState(0)

  useEffect(() => {
    return window.alter.onScreenshotUpdated((e) => {
      if (e.projectId === props.projectId) setVersion((v) => v + 1)
    })
  }, [props.projectId])

  useEffect(() => {
    let cancelled = false
    window.alter
      .getScreenshot(props.projectId)
      .then((r) => {
        if (!cancelled) setShot(r)
      })
      .catch(() => {
        if (!cancelled) setShot({ ok: false, error: 'Failed to read screenshot' })
      })
    return () => {
      cancelled = true
    }
  }, [props.projectId, props.refreshToken, version])

  const label = shot?.ok && shot.present ? describeScreenshot(props.projectName, shot.capturedAt) : null
  return (
    <section className="screenshots" aria-label={`${props.projectName} screenshot`}>
      <div className="shot-box">
        {shot?.ok && shot.present && label ? (
          <img className="shot-img" src={shot.dataUrl} alt={label.alt} title={label.title} />
        ) : (
          <div className="shot-empty">{shot === null ? 'Loading...' : shot.ok ? NO_SCREENSHOT_TEXT : `Screenshot unavailable: ${shot.error}`}</div>
        )}
      </div>
    </section>
  )
}
