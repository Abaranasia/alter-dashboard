export interface ChecklistSection {
  title: string
  done: number
  total: number
}

export interface Checklist {
  sections: ChecklistSection[]
  done: number
  total: number
}

const FENCE_RE = /^ {0,3}(`{3,}|~{3,})/
const HEADING_RE = /^ {0,3}#{1,6}\s+(.*?)(?:\s+#+)?\s*$/
const CHECKBOX_RE = /^\s*(?:[-*+]|\d+[.)])\s+\[([ xX])\](?:\s|$)/

/**
 * Groups GFM task-list checkboxes by the nearest preceding markdown heading.
 * Headings and checkboxes inside fenced code blocks are ignored. Handles CRLF.
 * Checkboxes before the first heading land in a section with an empty title.
 */
export function parseChecklist(text: string): Checklist {
  const sections: ChecklistSection[] = []
  let current: ChecklistSection | null = null
  let fence: string | null = null
  let done = 0
  let total = 0

  for (const line of text.split(/\r?\n/)) {
    const f = FENCE_RE.exec(line)
    if (fence !== null) {
      if (f && f[1]![0] === fence[0] && f[1]!.length >= fence.length && line.trim() === f[1]) fence = null
      continue
    }
    if (f) {
      fence = f[1]!
      continue
    }
    const h = HEADING_RE.exec(line)
    if (h) {
      current = { title: h[1]!, done: 0, total: 0 }
      sections.push(current)
      continue
    }
    const c = CHECKBOX_RE.exec(line)
    if (c) {
      if (current === null) {
        current = { title: '', done: 0, total: 0 }
        sections.push(current)
      }
      current.total++
      total++
      if (c[1] !== ' ') {
        current.done++
        done++
      }
    }
  }
  return { sections, done, total }
}
