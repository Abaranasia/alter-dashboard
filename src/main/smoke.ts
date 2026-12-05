import { PtySessions } from './sessions'

/** Spawns PowerShell through the real pty adapter and checks that it echoes. */
export function runPtySmoke(): Promise<{ ok: boolean; detail: string }> {
  return new Promise((resolve) => {
    let out = ''
    const env: Record<string, string> = {}
    for (const [k, v] of Object.entries(process.env)) if (v !== undefined) env[k] = v
    const sessions = new PtySessions({
      data: (_id, d) => {
        out += d
      },
      exit: (_id, code) => {
        const ok = out.includes('pty-smoke-ok')
        resolve({ ok, detail: `exit=${code} electron=${process.versions.electron} abi=${process.versions.modules}` })
      }
    })
    try {
      sessions.start({ file: 'powershell.exe', args: ['-NoLogo', '-NoProfile', '-Command', 'Write-Output pty-smoke-ok'], env }, process.cwd())
    } catch (e) {
      resolve({ ok: false, detail: (e as Error).message })
    }
    setTimeout(() => resolve({ ok: false, detail: 'timeout' }), 20_000)
  })
}
