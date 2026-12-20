import { ChevronDown } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { FONT_MONO } from '../constants'
import { ActivityPanel, useActivitySummary } from './ActivityMenu'
import { ProgramPanel, useAppControls } from './AppControls'
import LogsPanel from './LogsPanel'
import { StatusDots, StatusPanel, useSystemStatus } from './StatusMenu'

const TABS = [
  ['activity', 'Actividad'],
  ['status', 'Estado'],
  ['program', 'Programa'],
  ['logs', 'Logs'],
]

/**
 * Un único botón en el navbar que reúne la actividad (descargas, cola,
 * búsquedas), el estado de la configuración y el menú del programa.
 */
export default function NavHub({ transfers, queuedCount, searchCount, libraryCount, onCancelTransfer, onOpenLibrary, statusProps, logs = [] }) {
  const [open, setOpen] = useState(false)
  const [tab, setTab] = useState('activity')
  const rootRef = useRef(null)
  const close = () => setOpen(false)

  const activity = useActivitySummary({ transfers, queuedCount, searchCount, libraryCount })
  const system = useSystemStatus(statusProps)
  const controls = useAppControls(close)

  useEffect(() => {
    if (!open) return undefined
    const onPointerDown = (event) => {
      // Los diálogos de confirmación se pintan fuera: no cierran el panel.
      if (rootRef.current && !rootRef.current.contains(event.target) && !event.target.closest?.('[role="dialog"],[role="alertdialog"]')) setOpen(false)
    }
    const onKeyDown = (event) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  const updateReady = controls.isPendingReady || controls.hasUpdate
  const systemProblem = system.overall === 'error'

  // Si no hay nada en marcha pero algo del sistema falla o arranca, la cápsula lo dice.
  const idle = activity.summary.tone === 'idle'
  const summary = idle && system.overall !== 'ok' && system.overall !== 'off'
    ? { ...activity.summary, label: system.overallText }
    : activity.summary

  const toggle = () => {
    if (!open) {
      // Abre directamente donde hay algo que mirar.
      setTab(idle && systemProblem ? 'status' : idle && controls.isPendingReady ? 'program' : 'activity')
    }
    setOpen((value) => !value)
    activity.markSeen()
  }

  const badge = activity.unseenProblems || systemProblem
    ? 'bg-red-400'
    : updateReady
      ? 'bg-accent-2'
      : activity.unseenDone
        ? 'bg-accent'
        : null

  return (
    <div ref={rootRef} className="relative shrink-0">
      <button
        type="button"
        onClick={toggle}
        aria-expanded={open}
        aria-haspopup="dialog"
        title="Actividad, estado, programa y logs"
        className="activity-pill relative flex h-9 items-center gap-2 rounded-full text-sm sm:w-[14.5rem]"
        style={activity.toneStyle}
      >
        <summary.Icon size={15} className={`shrink-0 ${summary.spin ? 'animate-spin' : ''} ${summary.pulse ? 'animate-pulse' : ''}`} />
        <span className="hidden min-w-0 flex-1 truncate text-left font-medium sm:inline">{summary.label}</span>
        <span className="shrink-0 tabular-nums opacity-80" style={{ fontFamily: FONT_MONO }}>{summary.meta}</span>
        <span className="hidden border-l border-current/20 pl-2 sm:flex" title={system.overallText}>
          <StatusDots items={system.items} size="h-1.5 w-1.5" />
        </span>
        <ChevronDown size={13} className={`shrink-0 opacity-60 transition-transform ${open ? 'rotate-180' : ''}`} />
        {badge && <span className={`absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-surface ${badge}`} aria-hidden="true" />}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Actividad, estado y programa"
          className="absolute right-0 top-full z-50 mt-2 flex max-h-[min(78vh,640px)] w-[min(94vw,440px)] flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-[0_18px_48px_rgba(0,0,0,0.55)]"
        >
          <div className="border-b border-line p-2">
            <div className="seg flex" role="tablist">
              {TABS.map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={tab === key}
                  onClick={() => setTab(key)}
                  className="seg-tab relative flex flex-1 items-center justify-center gap-2"
                >
                  {label}
                  {key === 'status' && <StatusDots items={system.items} size="h-1.5 w-1.5" />}
                  {key === 'program' && updateReady && <span className="h-1.5 w-1.5 rounded-full bg-accent-2" aria-label="Actualización disponible" />}
                </button>
              ))}
            </div>
          </div>

          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
            {tab === 'activity' && (
              <ActivityPanel activity={activity} onCancelTransfer={onCancelTransfer} onOpenLibrary={onOpenLibrary} onClose={close} />
            )}
            {tab === 'status' && <StatusPanel system={system} />}
            {tab === 'program' && <ProgramPanel controls={controls} />}
            {tab === 'logs' && <LogsPanel logs={logs} backendOnline={statusProps?.backendOnline} />}
          </div>
        </div>
      )}

      {controls.overlay}
    </div>
  )
}
