import { spawn } from 'node:child_process'
import type { SpawnPort } from '../core/standaloneBuild'

/** Starts a GUI executable detached from the dashboard. Resolves on 'spawn' or on a start error. */
export const spawnDetached: SpawnPort = (exePath, cwd) =>
  new Promise((resolve) => {
    try {
      const child = spawn(exePath, [], { cwd, detached: true, stdio: 'ignore', shell: false })
      child.once('error', (err) => resolve({ ok: false, error: `Failed to launch: ${err.message}` }))
      child.once('spawn', () => {
        child.unref()
        resolve({ ok: true })
      })
    } catch (err) {
      resolve({ ok: false, error: `Failed to launch: ${(err as Error).message}` })
    }
  })
