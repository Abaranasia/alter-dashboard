import { useEffect, useState } from 'react'
import type { StandaloneBuildResult } from '../../../shared/ipc'
import { describeBuildAge } from '../../../shared/buildAge'

/** Latest standalone build date plus a launch button. The renderer only ever sends the project id. */
export function StandaloneBuild(props: { projectId: string; projectName: string; refreshToken: number }) {
  const [build, setBuild] = useState<StandaloneBuildResult | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const [launching, setLaunching] = useState(false)
  const [launchError, setLaunchError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    setFailure(null)
    window.alter
      .getStandaloneBuild(props.projectId)
      .then((r) => {
        if (!cancelled) setBuild(r)
      })
      .catch((e: unknown) => {
        if (!cancelled) setFailure(e instanceof Error ? e.message : 'Failed to read build info')
      })
    return () => {
      cancelled = true
    }
  }, [props.projectId, props.refreshToken])

  const launch = async (): Promise<void> => {
    setLaunching(true)
    setLaunchError(null)
    try {
      const r = await window.alter.launchStandalone(props.projectId)
      if (!r.ok) setLaunchError(r.error)
    } catch (e) {
      setLaunchError(e instanceof Error ? e.message : 'Failed to launch')
    } finally {
      setLaunching(false)
    }
  }

  const present = build?.ok === true && build.present
  const error = failure ?? (build && !build.ok ? build.error : null)
  let label: string
  let title: string
  if (build === null && !failure) {
    label = 'Checking...'
    title = 'Checking for a standalone build'
  } else if (build?.ok && build.present) {
    const age = describeBuildAge(build.builtAt, new Date())
    label = `${age.relative} (${build.config})`
    title = age.absolute
  } else {
    label = 'no standalone build found'
    title = 'No standalone build found'
  }

  return (
    <section className="standalone" aria-label={`${props.projectName} standalone build`}>
      <div className="standalone-info">
        <span className="muted">Latest build:</span>{' '}
        <span title={title}>{label}</span>
      </div>
      <button
        type="button"
        disabled={!present || launching}
        aria-busy={launching}
        title={present ? `Launch the latest ${props.projectName} standalone` : 'No standalone build found'}
        aria-label={`Launch ${props.projectName} standalone`}
        onClick={() => void launch()}
      >
        {launching ? 'Launching...' : 'Launch standalone'}
      </button>
      {(error ?? launchError) && (
        <p className="error standalone-error" role="alert">
          {error ?? launchError}
        </p>
      )}
    </section>
  )
}
