import type { DiscoverProjectsResult } from './ipc'

/** The notice text for a discovery result; null when there is nothing worth telling the user. */
export function discoveryMessage(found: DiscoverProjectsResult): string | null {
  if (!found.ok) return found.error
  if (found.added.length === 0) return null
  const n = found.added.length
  return `Added ${n} new project${n === 1 ? '' : 's'}: ${found.added.map((p) => p.name).join(', ')}`
}

/**
 * Next notice after a discovery run. `shown` is the discovery message currently on screen (if any): it is
 * replaced by a new message, or cleared when this run has nothing to report, while any unrelated notice
 * (a failed folder open, say) is left alone.
 */
export function applyDiscoveryNotice(
  current: string | null,
  shown: string | null,
  message: string | null
): { notice: string | null; shown: string | null } {
  if (message !== null) return { notice: message, shown: message }
  return { notice: current !== null && current === shown ? null : current, shown: null }
}
