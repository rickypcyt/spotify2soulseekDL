import { AlertTriangle, CheckCircle2, Clock3, Download, Headphones, X } from 'lucide-react'
import { FONT_MONO, formatSize, formatSpeed } from '../constants'
import { splitPath, transferFailureReason, transferPhase } from '../utils/resultFormat'
import FormatBadge from './FormatBadge'

/** slskd manda fechas UTC a veces sin «Z»: sin ella el navegador las tomaría como locales. */
export function parseSlskdDate(value) {
  if (!value || String(value).startsWith('0001')) return 0
  const text = String(value)
  const ms = Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(text) ? text : `${text}Z`)
  return Number.isFinite(ms) ? ms : 0
}

function formatDuration(seconds) {
  const s = Math.max(0, Math.round(seconds))
  if (s < 60) return `${s} s`
  if (s < 3600) return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
  return `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`
}

function since(value) {
  const ms = parseSlskdDate(value)
  return ms ? formatDuration((Date.now() - ms) / 1000) : ''
}

function timeOfDay(value) {
  const ms = parseSlskdDate(value)
  return ms ? new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''
}

/** Clasifica una transferencia de slskd en la fase que se muestra al usuario. */
export function transferStatus(transfer) {
  const s = String(transfer.state || '').toLowerCase()
  if (s.includes('succeeded') || (Number(transfer.percentComplete) >= 100 && !/errored|rejected|timedout|failed|cancel/.test(s))) return 'done'
  if (s.includes('cancel')) return 'cancelled'
  if (/errored|rejected|timedout|failed|aborted|error/.test(s)) return 'failed'
  return transferPhase(s) === 'downloading' ? 'downloading' : 'waiting'
}

function waitingText(transfer) {
  const phase = transferPhase(transfer.state)
  const who = `@${transfer.username}`
  const waited = since(transfer.requestedAt)
  const tail = waited ? ` · esperando ${waited}` : ''
  if (phase === 'local-queue') return `En tu cola local (slskd limita las descargas simultáneas)${tail}`
  if (phase === 'remote-queue') {
    const place = Number(transfer.placeInQueue)
    return `En la cola de ${who}${place > 0 ? ` · puesto ${place}` : ''}${tail}`
  }
  if (phase === 'requested') return `Pedido a ${who}, esperando respuesta${tail}`
  if (phase === 'connecting') return `Conectando con ${who}${tail}`
  return `${transfer.state || 'Pendiente'}${tail}`
}

const STATUS_STYLE = {
  downloading: { Icon: Download, icon: 'text-accent' },
  waiting: { Icon: Clock3, icon: 'text-amber-300' },
  done: { Icon: CheckCircle2, icon: 'text-accent' },
  failed: { Icon: AlertTriangle, icon: 'text-red-300' },
  cancelled: { Icon: X, icon: 'text-dim' },
}

export default function TransferRow({ transfer, onCancel }) {
  const status = transferStatus(transfer)
  const { Icon, icon } = STATUS_STYLE[status]
  const { base, folder } = splitPath(transfer.filename || '')
  const ext = (String(transfer.filename || '').match(/\.([a-z0-9]{2,5})$/i)?.[1] || '').toUpperCase()
  const title = transfer.trackName
    ? `${transfer.trackName}${transfer.artists ? ` — ${transfer.artists}` : ''}`
    : base
  const percent = Math.max(0, Math.min(100, Math.round(Number(transfer.percentComplete) || 0)))
  const size = Number(transfer.size) || 0
  const done = Number(transfer.bytesTransferred) || 0
  const speed = Number(transfer.averageSpeed) || 0
  const remaining = speed > 0 && size > done ? (size - done) / speed : 0
  const finished = status === 'done' || status === 'failed' || status === 'cancelled'

  let detail
  if (status === 'downloading') {
    detail = [
      `${percent}%`,
      size ? `${formatSize(done) || '0 B'} de ${formatSize(size)}` : '',
      speed ? formatSpeed(speed) : '',
      remaining ? `quedan ~${formatDuration(remaining)}` : '',
    ].filter(Boolean).join(' · ')
  } else if (status === 'waiting') {
    detail = waitingText(transfer)
  } else if (status === 'failed') {
    detail = transferFailureReason({ transferState: transfer.state, exception: transfer.exception, username: transfer.username })
  } else if (status === 'cancelled') {
    detail = 'Cancelada'
  } else {
    const took = parseSlskdDate(transfer.startedAt) && parseSlskdDate(transfer.endedAt)
      ? formatDuration((parseSlskdDate(transfer.endedAt) - parseSlskdDate(transfer.startedAt)) / 1000)
      : ''
    detail = [
      transfer.kind === 'preview' ? 'En temporales' : transfer.path ? `Guardada en ${transfer.path}` : 'Completada',
      took ? `en ${took}` : '',
      speed ? formatSpeed(speed) : '',
    ].filter(Boolean).join(' · ')
  }

  const meta = [
    `@${transfer.username}`,
    size ? formatSize(size) : '',
    transfer.folder ? `→ ${transfer.folder}` : '',
    finished && transfer.endedAt ? timeOfDay(transfer.endedAt) : '',
  ].filter(Boolean)

  return (
    <li className="group rounded-lg border border-line bg-sunken px-3 py-2.5">
      <div className="flex items-start gap-2.5">
        <Icon size={15} className={`mt-0.5 shrink-0 ${icon} ${status === 'waiting' ? 'animate-pulse' : ''}`} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <p className="min-w-0 flex-1 truncate text-sm font-medium text-fg" title={transfer.filename}>{title}</p>
            {transfer.kind === 'preview' && (
              <span className="flex shrink-0 items-center gap-1 rounded-full border border-line-strong px-1.5 py-px text-[10px] text-muted" title="Escucha previa (se guarda en Temporales)">
                <Headphones size={10} /> preview
              </span>
            )}
          </div>
          {transfer.trackName && (
            <p className="truncate text-xs text-dim" title={transfer.filename}>{base}{folder ? ` · ${folder}` : ''}</p>
          )}
          <p
            className={`mt-1 text-xs leading-relaxed ${status === 'failed' ? 'text-red-200' : status === 'waiting' ? 'text-amber-100/90' : 'text-muted'}`}
          >
            {detail}
          </p>
          {status === 'downloading' && (
            <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-line" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
              <div className="h-full rounded-full bg-accent transition-[width] duration-500" style={{ width: `${percent}%` }} />
            </div>
          )}
          <div className="mt-1 flex min-w-0 items-center gap-1.5">
            {ext && <FormatBadge ext={ext} size="sm" className="shrink-0" />}
            <p className="min-w-0 truncate text-[11px] text-dim" style={{ fontFamily: FONT_MONO }}>{meta.join(' · ')}</p>
          </div>
        </div>
        {!finished && onCancel && (
          <button
            type="button"
            onClick={() => onCancel(transfer.username, transfer.filename)}
            title="Cancelar descarga"
            aria-label={`Cancelar ${title}`}
            className="shrink-0 rounded-md border border-line-strong p-1 text-muted transition-colors hover:border-red-400/50 hover:text-red-200"
          >
            <X size={13} />
          </button>
        )}
      </div>
    </li>
  )
}
