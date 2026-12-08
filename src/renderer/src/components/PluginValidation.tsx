import { useEffect, useState } from 'react'
import type { PluginBuildResult, SimpleResult } from '../../../shared/ipc'

/** pluginval action and pass/fail badge. The renderer only ever sends the project id; main finds the .vst3. */
export function PluginValidation(props: {
  projectId: string
  projectName: string
  refreshToken: number
  /** True while a build is in progress for this project (validating a half-written plugin is pointless). */
  building: boolean
  /** True while a validation is in progress for this project. */
  validating: boolean
  /** Verdict of the newest finished validation in this session; null when none finished yet. */
  result: boolean | null
  onValidate: (projectId: string) => Promise<SimpleResult>
}) {
  const [plugin, setPlugin] = useState<PluginBuildResult | null>(null)
  const [starting, setStarting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    window.alter
      .getPluginBuild(props.projectId)
      .then((r) => {
        if (!cancelled) setPlugin(r)
      })
      .catch((e: unknown) => {
        if (!cancelled) setPlugin({ ok: false, error: e instanceof Error ? e.message : 'Failed to read plugin build info' })
      })
    return () => {
      cancelled = true
    }
  }, [props.projectId, props.refreshToken])

  const start = async (): Promise<void> => {
    setStarting(true)
    setError(null)
    try {
      const r = await props.onValidate(props.projectId)
      if (!r.ok) setError(r.error)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to start validation')
    } finally {
      setStarting(false)
    }
  }

  const present = plugin?.ok === true && plugin.present
  const busy = starting || props.validating
  const disabled = busy || props.building || !present
  const title = props.validating
    ? `A ${props.projectName} validation is in progress`
    : props.building
      ? `A ${props.projectName} build is in progress; wait for it to finish`
      : present
        ? `Run pluginval on the latest ${props.projectName} .vst3 in a terminal tab`
        : plugin === null
          ? 'Checking for a built .vst3'
          : 'No built .vst3 found'
  const loadError = plugin && !plugin.ok ? plugin.error : null

  return (
    <section className="standalone" aria-label={`${props.projectName} plugin validation`}>
      <div className="standalone-info">
        <span className="muted">Validation:</span>{' '}
        {props.result === null ? (
          <span className="muted">not run</span>
        ) : (
          <span className={props.result ? 'badge badge-pass' : 'badge badge-fail'}>{props.result ? 'pass' : 'fail'}</span>
        )}
      </div>
      <div className="standalone-actions">
        <button
          type="button"
          disabled={disabled}
          aria-busy={busy}
          title={title}
          aria-label={`Validate ${props.projectName} plugin`}
          onClick={() => void start()}
        >
          {props.validating ? 'Validating...' : starting ? 'Starting...' : 'Validate plugin'}
        </button>
      </div>
      {(error ?? loadError) && (
        <p className="error standalone-error" role="alert">
          {error ?? loadError}
        </p>
      )}
    </section>
  )
}
