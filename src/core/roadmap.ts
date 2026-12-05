import { joinPath, type FsPort } from './fs'
import { parseChecklist, type ChecklistSection } from './markdown'

export interface RoadmapDeps {
  fs: FsPort
}

export type RoadmapSection = ChecklistSection

export type RoadmapResult =
  | { ok: true; present: false }
  | { ok: true; present: true; sections: RoadmapSection[]; done: number; total: number }
  | { ok: false; error: string }

export function parseRoadmap(text: string): { sections: RoadmapSection[]; done: number; total: number } {
  return parseChecklist(text)
}

export async function readRoadmap(projectPath: string, deps: RoadmapDeps): Promise<RoadmapResult> {
  const file = joinPath(projectPath, 'ROADMAP.md')
  try {
    if (!(await deps.fs.pathExists(file))) return { ok: true, present: false }
    const text = await deps.fs.readFile(file)
    return { ok: true, present: true, ...parseRoadmap(text) }
  } catch (e) {
    return { ok: false, error: `Cannot read ${file}: ${(e as Error).message}` }
  }
}
