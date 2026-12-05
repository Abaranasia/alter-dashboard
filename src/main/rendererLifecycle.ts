export interface NavigationInfo {
  isMainFrame: boolean
  isSameDocument: boolean
  /** Main-frame document navigations seen before this one (0 for the very first load). */
  documentsStarted: number
}

/**
 * True when a navigation means the renderer is about to lose its in-memory state (reload or
 * new document), so main must end the sessions it can no longer display. The initial load,
 * same-document navigations (hash, HMR) and subframes never qualify.
 */
export function shouldTeardownOnNavigation(n: NavigationInfo): boolean {
  return n.isMainFrame && !n.isSameDocument && n.documentsStarted > 0
}
