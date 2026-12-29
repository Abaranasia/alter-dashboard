import type { AddedProject, PersistResult } from './discoverProjects'
import { singleFlight } from './singleFlight'

/**
 * Discovery now also runs on main's own initiative (root handover). `discover` is for main; `report` is
 * for the renderer and returns everything added since its last report, so no new project goes unannounced.
 */
export function createDiscoveryReport(run: () => Promise<PersistResult>): {
  discover: () => Promise<PersistResult>
  report: () => Promise<PersistResult>
} {
  const unreported = new Map<string, AddedProject>()
  const discover = singleFlight(async () => {
    const result = await run()
    if (result.ok) for (const project of result.added) unreported.set(project.id, project)
    return result
  })
  const report = singleFlight(async (): Promise<PersistResult> => {
    const result = await discover()
    if (!result.ok) return result
    const added = [...unreported.values()]
    unreported.clear()
    return { ok: true, added }
  })
  return { discover, report }
}
