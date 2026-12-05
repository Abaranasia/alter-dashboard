import { useEffect, useState } from 'react'
import type { SimpleResult, StandaloneBuildResult } from '../../../shared/ipc'
import { describeBuildAge } from '../../../shared/buildAge'

/** Latest standalone build date plus launch and build buttons. The renderer only ever sends the project id. */
export function StandaloneBuild(props: {
  projectId: string
  projectName: string
  refreshToken: number
  /** True when plugins.yaml defines a build block; the command itself never reaches the renderer. */
  canBuild: boolean
  /** True while a build is in progress for this project (cleared when it finishes, exits or its tab closes). */
  building: boolean
  onBuild: (projectId: string) => Promise<SimpleResult>
}) {
  const [build, setBuild] = useState<StandaloneBuildResult | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const [launching, setLaunching] = useState(false)
  const [launchError, setLaunchError] = useState<string | null>(null)
  const [starting, setStarting] = useState(false)
  const [buildError, setBuildError] = useState<string | null>(null)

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
    setBuildError(null)
    try {
      const r = await window.alter.launchStandalone(props.projectId)
      if (!r.ok) setLaunchError(r.error)
    } catch (e) {
      setLaunchError(e instanceof Error ? e.message : 'Failed to launch')
    } finally {
      setLaunching(false)
    }
  }

  const startBuild = async (): Promise<void> => {
    setStarting(true)
    setBuildError(null)
    setLaunchError(null)
    try {
      const r = await props.onBuild(props.projectId)
      if (!r.ok) setBuildError(r.error)
    } catch (e) {
      setBuildError(e instanceof Error ? e.message : 'Failed to start build')
    } finally {
      setStarting(false)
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
      <div className="standalone-actions">
        {props.canBuild && (
          <button
            type="button"
            className={build !== null && !present ? 'primary' : undefined}
            disabled={starting || props.building}
            aria-busy={starting || props.building}
            title={
              props.building
                ? `A ${props.projectName} build is in progress; wait for it to finish`
                : `Run the ${props.projectName} build in a terminal tab`
            }
            aria-label={
              props.building
                ? `Building ${props.projectName} standalone`
                : `${present ? 'Rebuild' : 'Build'} ${props.projectName} standalone`
            }
            onClick={() => void startBuild()}
          >
            {props.building ? 'Building...' : starting ? 'Starting...' : present ? 'Rebuild' : 'Build standalone'}
          </button>
        )}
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
      </div>
      {(error ?? launchError ?? buildError) && (
        <p className="error standalone-error" role="alert">
          {error ?? launchError ?? buildError}
        </p>
      )}
    </section>
  )
}
