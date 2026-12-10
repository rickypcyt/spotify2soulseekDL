import { forwardRef } from 'react'
import { StatusDot } from './ui'
import { FONT_MONO } from '../constants'

const LogsPanel = forwardRef(function LogsPanel({ logs, backendOnline }, ref) {
  return (
    <div className="flex min-h-[calc(100vh-15rem)] h-[calc(100vh-15rem)] flex-col rounded-lg border border-line">
      <div className="flex items-center justify-between border-b border-line px-3 py-2">
        <h2 className="text-xs text-muted">logs</h2>
        <StatusDot ok={backendOnline} />
      </div>
      <pre
        ref={ref}
        className="min-h-0 flex-1 overflow-y-auto whitespace-pre-wrap bg-sunken p-3 text-[11px] leading-relaxed text-accent"
        style={{ fontFamily: FONT_MONO }}
      >
        {logs.join('\n')}
      </pre>
    </div>
  )
})

export default LogsPanel
