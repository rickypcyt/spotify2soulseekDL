import { useEffect, useRef } from 'react'
import { StatusDot } from './ui'
import { FONT_MONO } from '../constants'

/** Log del backend, pegado al final a medida que llegan líneas nuevas. */
export default function LogsPanel({ logs, backendOnline }) {
  const ref = useRef(null)

  useEffect(() => {
    if (ref.current) ref.current.scrollTop = ref.current.scrollHeight
  }, [logs])

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center justify-between border-b border-line px-3 py-2">
        <span className="text-xs text-muted">Backend {backendOnline ? 'conectado' : 'sin conexión'}</span>
        <StatusDot ok={backendOnline} />
      </div>
      <pre
        ref={ref}
        className="h-[min(60vh,520px)] min-h-0 overflow-y-auto whitespace-pre-wrap bg-sunken p-3 text-[11px] leading-relaxed text-accent"
        style={{ fontFamily: FONT_MONO }}
      >
        {logs.length ? logs.join('\n') : 'Sin logs todavía.'}
      </pre>
    </div>
  )
}
