const pad = (n: number): string => String(n).padStart(2, '0')
const dayStart = (d: Date): number => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()

/** Local-time label for a build timestamp plus a short relative description. */
export function describeBuildAge(iso: string, now: Date): { absolute: string; relative: string } {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return { absolute: iso, relative: iso }
  const days = Math.max(0, Math.round((dayStart(now) - dayStart(d)) / 86_400_000))
  const time = `${pad(d.getHours())}:${pad(d.getMinutes())}`
  const relative = days === 0 ? `today ${time}` : days === 1 ? `yesterday ${time}` : `${days} days ago`
  return { absolute: d.toLocaleString(), relative }
}
