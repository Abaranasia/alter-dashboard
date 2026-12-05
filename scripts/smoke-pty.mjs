// Builds the app and runs Electron headlessly to prove node-pty works under Electron's ABI.
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const electron = require('electron')
const build = spawnSync('npx', ['electron-vite', 'build'], { stdio: 'inherit', shell: true })
if (build.status !== 0) process.exit(build.status ?? 1)
const run = spawnSync(electron, ['.'], { stdio: 'inherit', env: { ...process.env, ALTER_PTY_SMOKE: '1' } })
process.exit(run.status ?? 1)
