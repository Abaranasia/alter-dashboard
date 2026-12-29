import { FitAddon } from '@xterm/addon-fit'
import { Terminal } from '@xterm/xterm'
import '@xterm/xterm/css/xterm.css'
import { useEffect, useRef } from 'react'
import { terminalStore } from '../terminalStore'

export function TerminalView({ sessionId, active }: { sessionId: string; active: boolean }) {
  const host = useRef<HTMLDivElement>(null)
  const fitRef = useRef<FitAddon | null>(null)
  const termRef = useRef<Terminal | null>(null)

  useEffect(() => {
    const el = host.current
    if (!el) return
    const term = new Terminal({
      fontFamily: 'Consolas, "Cascadia Mono", monospace',
      fontSize: 13,
      cursorBlink: true,
      theme: { background: '#0b0d11', foreground: '#d7dae0' }
    })
    const fit = new FitAddon()
    fitRef.current = fit
    termRef.current = term
    term.loadAddon(fit)
    term.open(el)

    const sync = (): void => {
      if (el.offsetWidth === 0) return
      fit.fit()
      window.alter.resize(sessionId, term.cols, term.rows)
    }
    sync()
    terminalStore.get(sessionId)?.chunks.forEach((c) => term.write(c))
    const offData = terminalStore.onData(sessionId, (d) => term.write(d))
    const input = term.onData((d) => window.alter.sendInput(sessionId, d))
    const ro = new ResizeObserver(sync)
    ro.observe(el)
    return () => {
      ro.disconnect()
      input.dispose()
      offData()
      term.dispose()
    }
  }, [sessionId])

  useEffect(() => {
    if (!active) return
    fitRef.current?.fit()
    // Ready to type right after switching to the tab.
    termRef.current?.focus()
  }, [active])

  return <div ref={host} className="terminal-host" style={{ display: active ? 'block' : 'none' }} />
}
