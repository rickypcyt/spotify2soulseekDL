import { AlertTriangle, CheckCircle2, ChevronDown, Clock3, Cloud, Download, Info, Library, LoaderCircle, Music, Search, X, Youtube } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { FONT_MONO } from '../constants'
import { activity, useActivity } from '../utils/activity'
import { externalJobs, isExternalJobActive, useExternalJobs } from '../utils/externalJobs'
import { splitPath } from '../utils/resultFormat'

const isDownloading = (transfer) => String(transfer.state || '').toLowerCase().includes('inprogress')

const SOURCE_ICONS = { youtube: Youtube, soundcloud: Cloud }
const STAGE_LABELS = { download: 'descargando', convert: 'convirtiendo a AIFF', save: 'guardando' }

const KIND_ICONS = { download: Download, preview: Music, search: Search }
const STATUS_ICONS = {
  success: [CheckCircle2, 'text-accent'],
  error: [AlertTriangle, 'text-red-300'],
  warning: [AlertTriangle, 'text-amber-300'],
  info: [Info, 'text-muted'],
}

function timeAgo(at) {
  const seconds = Math.max(0, Math.round((Date.now() - at) / 1000))
  if (seconds < 60) return 'ahora'
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `hace ${minutes} min`
  return `hace ${Math.round(minutes / 60)} h`
}

function Section({ title, count, children }) {
  return (
    <section className="border-t border-line px-4 py-3 first:border-t-0">
      <h4 className="mb-2 flex items-center justify-between text-[11px] font-medium uppercase tracking-wide text-dim">
        {title}
        {count !== undefined && <span style={{ fontFamily: FONT_MONO }}>{count}</span>}
      </h4>
      {children}
    </section>
  )
}

function ProgressBar({ percent, queued }) {
  return (
    <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-line">
      <div
        className={`h-full rounded-full transition-[width] duration-500 ${queued ? 'w-1/4 animate-pulse bg-amber-400/60' : 'bg-accent'}`}
        style={queued ? undefined : { width: `${Math.max(2, Math.min(100, percent))}%` }}
      />
    </div>
  )
}

/**
 * Estado de la actividad en el navbar: siempre visible (descargando, en cola,
 * buscando o inactivo) y, al pulsarlo, el detalle de todo lo que está en marcha.
 * Sustituye a los toasts de progreso.
 */
export default function ActivityMenu({
  transfers = [],
  queuedCount = 0,
  searchCount = 0,
  libraryCount = 0,
  onCancelTransfer,
  onOpenLibrary,
}) {
  const [open, setOpen] = useState(false)
  const [seenAt, setSeenAt] = useState(() => Date.now())
  const rootRef = useRef(null)
  const items = useActivity()
  const externalActive = useExternalJobs().filter(isExternalJobActive)

  useEffect(() => {
    if (!open) return undefined
    const onPointerDown = (event) => {
      if (rootRef.current && !rootRef.current.contains(event.target)) setOpen(false)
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

  const downloading = transfers.filter(isDownloading)
  const waiting = transfers.filter((transfer) => !isDownloading(transfer))
  const externalRunning = externalActive.filter((job) => job.status === 'running')
  const externalQueued = externalActive.length - externalRunning.length
  const running = items.filter((item) => item.status === 'running')
  const recent = items.filter((item) => item.status !== 'running')
  const unseenProblems = recent.filter((item) => (item.status === 'error' || item.status === 'warning') && item.at > seenAt).length
  const unseenDone = recent.filter((item) => item.status === 'success' && item.at > seenAt).length
  const downloadingCount = downloading.length + externalRunning.length
  const averagePercent = downloadingCount
    ? Math.round((
      downloading.reduce((sum, transfer) => sum + (Number(transfer.percentComplete) || 0), 0)
      + externalRunning.reduce((sum, job) => sum + (Number(job.percent) || 0), 0)
    ) / downloadingCount)
    : 0
  const waitingTotal = waiting.length + queuedCount + externalQueued
  const runningPreviews = running.filter((item) => item.kind === 'preview').length

  // Resumen de la cápsula, por prioridad.
  const summary = downloadingCount
    ? { tone: 'accent', Icon: LoaderCircle, spin: true, label: `Descargando ${downloadingCount}`, meta: `${averagePercent}%` }
    : waitingTotal
      ? { tone: 'amber', Icon: Clock3, label: 'En espera', meta: String(waitingTotal) }
      : searchCount
        ? { tone: 'accent', Icon: Search, pulse: true, label: 'Buscando', meta: String(searchCount) }
        : runningPreviews || running.length
          ? { tone: 'accent', Icon: LoaderCircle, spin: true, label: 'Preparando', meta: String(running.length) }
          : { tone: 'idle', Icon: CheckCircle2, label: 'Todo listo', meta: String(libraryCount) }

  const toneStyle = {
    accent: { '--pill-fg': 'rgb(var(--c-accent))', '--pill-bg': 'rgb(var(--c-accent) / 0.1)', '--pill-border': 'rgb(var(--c-accent) / 0.35)' },
    amber: { '--pill-fg': 'rgb(253 230 138)', '--pill-bg': 'rgb(251 191 36 / 0.1)', '--pill-border': 'rgb(251 191 36 / 0.35)' },
    idle: { '--pill-fg': 'rgb(var(--c-muted))', '--pill-bg': 'rgb(var(--c-sunken))', '--pill-border': 'rgb(var(--c-line))' },
  }[summary.tone]

  const toggle = () => {
    setOpen((value) => !value)
    setSeenAt(Date.now())
  }

  return (
    <div ref={rootRef} className="relative shrink-0">
      <button
        type="button"
        onClick={toggle}
        aria-expanded={open}
        aria-haspopup="dialog"
        title="Actividad: descargas, cola y búsquedas"
        className="activity-pill relative flex h-9 items-center gap-2 rounded-full text-sm"
        style={toneStyle}
      >
        <summary.Icon size={15} className={`${summary.spin ? 'animate-spin' : ''} ${summary.pulse ? 'animate-pulse' : ''}`} />
        <span className="hidden font-medium sm:inline">{summary.label}</span>
        <span className="tabular-nums opacity-80" style={{ fontFamily: FONT_MONO }}>{summary.meta}</span>
        <ChevronDown size={13} className={`opacity-60 transition-transform ${open ? 'rotate-180' : ''}`} />
        {(unseenProblems > 0 || unseenDone > 0) && (
          <span
            className={`absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-surface ${unseenProblems ? 'bg-red-400' : 'bg-accent'}`}
            aria-label={unseenProblems ? `${unseenProblems} aviso(s) nuevos` : `${unseenDone} terminada(s)`}
          />
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Actividad"
          className="absolute right-0 top-full z-50 mt-2 flex max-h-[min(78vh,640px)] w-[min(94vw,420px)] flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-[0_18px_48px_rgba(0,0,0,0.55)]"
        >
          <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
            <div>
              <h3 className="text-sm font-semibold text-fg">Actividad</h3>
              <p className="text-xs text-muted">
                {downloadingCount} descargando · {waitingTotal} en espera · {searchCount} búsqueda(s)
              </p>
            </div>
            <span className="flex items-center gap-1.5 text-xs text-muted" title="Canciones en la biblioteca" style={{ fontFamily: FONT_MONO }}>
              <Library size={14} className="text-accent" /> {libraryCount}
            </span>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto">
            {downloading.length === 0 && waiting.length === 0 && externalActive.length === 0 && running.length === 0 && recent.length === 0 && !queuedCount && !searchCount && (
              <div className="flex flex-col items-center gap-2 px-6 py-10 text-center text-sm text-muted">
                <CheckCircle2 size={26} className="text-dim" />
                Nada en marcha. Las descargas y búsquedas aparecerán aquí.
              </div>
            )}

            {(downloading.length > 0 || waiting.length > 0) && (
              <Section title="Soulseek" count={downloading.length + waiting.length}>
                <ul className="space-y-2.5">
                  {[...downloading, ...waiting].map((transfer, index) => {
                    const active = isDownloading(transfer)
                    const percent = Math.round(Number(transfer.percentComplete) || 0)
                    return (
                      <li key={`${transfer.username}-${transfer.filename}-${index}`} className="group">
                        <div className="flex items-center gap-2">
                          <span className="min-w-0 flex-1 truncate text-sm text-fg" title={transfer.filename}>
                            {splitPath(transfer.filename).base}
                          </span>
                          <span className={`shrink-0 text-xs tabular-nums ${active ? 'text-accent' : 'text-amber-200'}`} style={{ fontFamily: FONT_MONO }}>
                            {active ? `${percent}%` : 'en cola'}
                          </span>
                          {onCancelTransfer && (
                            <button
                              type="button"
                              onClick={() => onCancelTransfer(transfer.username, transfer.filename)}
                              title="Cancelar"
                              aria-label={`Cancelar ${splitPath(transfer.filename).base}`}
                              className="btn-icon flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-dim opacity-60 transition-opacity hover:text-red-300 group-hover:opacity-100"
                            >
                              <X size={13} />
                            </button>
                          )}
                        </div>
                        <ProgressBar percent={percent} queued={!active} />
                        <p className="mt-1 truncate text-[11px] text-dim" style={{ fontFamily: FONT_MONO }}>
                          @{transfer.username} · {transfer.state}
                        </p>
                      </li>
                    )
                  })}
                </ul>
              </Section>
            )}

            {externalActive.length > 0 && (
              <Section title="YouTube · SoundCloud" count={externalActive.length}>
                <ul className="space-y-2.5">
                  {externalActive.map((job) => {
                    const queued = job.status === 'queued'
                    const percent = Math.round(Number(job.percent) || 0)
                    const SourceIcon = SOURCE_ICONS[job.source] || Download
                    return (
                      <li key={job.id} className="group">
                        <div className="flex items-center gap-2">
                          <SourceIcon size={13} className="shrink-0 text-dim" />
                          <span className="min-w-0 flex-1 truncate text-sm text-fg" title={job.title}>{job.title}</span>
                          <span className={`shrink-0 text-xs tabular-nums ${queued ? 'text-amber-200' : 'text-accent'}`} style={{ fontFamily: FONT_MONO }}>
                            {queued ? 'en cola' : `${percent}%`}
                          </span>
                          <button
                            type="button"
                            onClick={() => externalJobs.cancel(job.id)}
                            title="Cancelar"
                            aria-label={`Cancelar ${job.title}`}
                            className="btn-icon flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-dim opacity-60 transition-opacity hover:text-red-300 group-hover:opacity-100"
                          >
                            <X size={13} />
                          </button>
                        </div>
                        <ProgressBar percent={percent} queued={queued} />
                        <p className="mt-1 truncate text-[11px] text-dim" style={{ fontFamily: FONT_MONO }}>
                          {queued ? 'esperando turno' : STAGE_LABELS[job.stage] || job.stage} · → {job.folder || 'temporales'}
                        </p>
                      </li>
                    )
                  })}
                </ul>
              </Section>
            )}

            {(running.length > 0 || queuedCount > 0 || searchCount > 0) && (
              <Section title="En proceso" count={running.length}>
                <ul className="space-y-2">
                  {running.map((item) => {
                    const Icon = KIND_ICONS[item.kind] || LoaderCircle
                    return (
                      <li key={item.id} className="flex items-center gap-2.5 text-sm text-fg">
                        <span className="relative flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-accent/10 text-accent">
                          <Icon size={13} />
                          <LoaderCircle size={28} strokeWidth={1.5} className="absolute inset-0 animate-spin opacity-40" />
                        </span>
                        <span className="min-w-0 flex-1 truncate" title={item.text}>{item.text}</span>
                      </li>
                    )
                  })}
                </ul>
                {(queuedCount > 0 || searchCount > 0) && (
                  <div className="mt-2.5 flex flex-wrap gap-2 text-xs">
                    {queuedCount > 0 && (
                      <span className="flex items-center gap-1.5 rounded-full border border-amber-400/30 bg-amber-400/10 px-2.5 py-1 text-amber-200">
                        <Clock3 size={12} /> {queuedCount} esperando turno
                      </span>
                    )}
                    {searchCount > 0 && (
                      <span className="flex items-center gap-1.5 rounded-full border border-accent/30 bg-accent/10 px-2.5 py-1 text-accent">
                        <Search size={12} className="animate-pulse" /> {searchCount} búsqueda(s) activas
                      </span>
                    )}
                  </div>
                )}
              </Section>
            )}

            {recent.length > 0 && (
              <Section title="Recientes">
                <ul className="space-y-1">
                  {recent.map((item) => {
                    const [Icon, color] = STATUS_ICONS[item.status] || STATUS_ICONS.info
                    return (
                      <li key={item.id} className="group flex items-start gap-2.5 rounded-lg px-1.5 py-1.5 hover:bg-surface-2">
                        <Icon size={15} className={`mt-0.5 shrink-0 ${color}`} />
                        <div className="min-w-0 flex-1">
                          <p className="break-words text-sm leading-snug text-fg [overflow-wrap:anywhere]">{item.text}</p>
                          <div className="mt-0.5 flex items-center gap-3 text-[11px] text-dim">
                            <span>{timeAgo(item.at)}</span>
                            {item.action && (
                              <button
                                type="button"
                                onClick={() => {
                                  item.action.onAction()
                                  setOpen(false)
                                }}
                                className="btn-icon !p-0 font-medium text-accent hover:underline"
                              >
                                {item.action.label} →
                              </button>
                            )}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => activity.dismiss(item.id)}
                          aria-label="Quitar"
                          className="btn-icon flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-dim opacity-0 transition-opacity hover:text-fg group-hover:opacity-100"
                        >
                          <X size={12} />
                        </button>
                      </li>
                    )
                  })}
                </ul>
              </Section>
            )}
          </div>

          <div className="flex items-center justify-between gap-2 border-t border-line px-4 py-2.5">
            <button
              type="button"
              onClick={() => activity.clearFinished()}
              disabled={recent.length === 0}
              className="btn-icon !px-2 !py-1 text-xs text-muted hover:text-fg disabled:opacity-40"
            >
              Limpiar recientes
            </button>
            <button
              type="button"
              onClick={() => {
                onOpenLibrary?.()
                setOpen(false)
              }}
              className="btn-icon flex items-center gap-1.5 rounded-full !px-3 !py-1.5 text-xs font-medium text-fg"
            >
              <Library size={13} /> Abrir biblioteca
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
