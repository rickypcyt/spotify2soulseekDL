import { ChevronDown } from 'lucide-react'
import TransferRow, { parseSlskdDate, transferStatus } from './TransferRow'
import { FONT_MONO, formatSpeed } from '../constants'

function Section({ title, count, children }) {
  if (!count) return null
  return (
    <section>
      <p className="mb-1.5 flex items-center gap-2 text-[11px] uppercase tracking-[0.12em] text-dim" style={{ fontFamily: FONT_MONO }}>
        {title}
        <span className="rounded-full border border-line-strong px-1.5 text-[10px] text-muted">{count}</span>
      </p>
      <ul className="space-y-1.5">{children}</ul>
    </section>
  )
}

function Stat({ value, label, tone = 'text-fg' }) {
  return (
    <div className="min-w-0 flex-1 rounded-lg border border-line bg-sunken px-2.5 py-2">
      <p className={`truncate text-sm font-semibold ${tone}`} style={{ fontFamily: FONT_MONO }}>{value}</p>
      <p className="truncate text-[11px] text-dim">{label}</p>
    </div>
  )
}

const rowKey = (transfer, index) => `${transfer.username}-${transfer.filename}-${index}`

export default function TransfersPanel({
  diagnostics,
  activeTransfers,
  completedTransfers,
  completedTransfersOpen,
  onToggleCompletedTransfers,
  onCancelTransfer,
  embedded = false,
}) {
  const downloading = activeTransfers.filter((transfer) => transferStatus(transfer) === 'downloading')
  // En espera: primero las que más llevan esperando.
  const waiting = activeTransfers
    .filter((transfer) => transferStatus(transfer) !== 'downloading')
    .sort((a, b) => (parseSlskdDate(a.requestedAt) || Infinity) - (parseSlskdDate(b.requestedAt) || Infinity))
  const finished = [...completedTransfers].sort(
    (a, b) => (parseSlskdDate(b.endedAt) || 0) - (parseSlskdDate(a.endedAt) || 0),
  )
  const failedCount = finished.filter((transfer) => transferStatus(transfer) === 'failed').length
  const doneCount = finished.filter((transfer) => transferStatus(transfer) === 'done').length
  const totalSpeed = downloading.reduce((sum, transfer) => sum + (Number(transfer.averageSpeed) || 0), 0)
  const overallPercent = downloading.length
    ? Math.round(downloading.reduce((sum, transfer) => sum + (Number(transfer.percentComplete) || 0), 0) / downloading.length)
    : 0

  return (
    <div className={embedded ? 'flex w-full min-w-0 flex-col' : 'flex h-full w-full min-w-0 flex-col rounded-lg border border-line'}>
      <div className={`${embedded ? 'hidden' : 'flex'} items-center justify-between border-b border-line px-3 py-2`}>
        <h2 className="text-xs text-muted">descargas en curso y en cola</h2>
        <span className="rounded-full border border-line-strong px-2 py-0.5 text-[10px] text-fg" style={{ fontFamily: FONT_MONO }}>
          {activeTransfers.length}
        </span>
      </div>
      <div className={embedded ? 'min-h-0 flex-1 text-sm text-fg' : 'min-h-0 flex-1 overflow-y-auto bg-sunken p-3 text-fg'}>
        {!diagnostics ? (
          <p className="text-xs text-muted" style={{ fontFamily: FONT_MONO }}>cargando…</p>
        ) : (
          <div className="space-y-4">
            <div className="flex gap-2">
              <Stat
                value={downloading.length ? `${downloading.length} · ${overallPercent}%` : '0'}
                label="descargando"
                tone={downloading.length ? 'text-accent' : 'text-muted'}
              />
              <Stat value={waiting.length} label="en espera" tone={waiting.length ? 'text-amber-200' : 'text-muted'} />
              <Stat value={totalSpeed ? formatSpeed(totalSpeed) : '—'} label="velocidad" tone={totalSpeed ? 'text-fg' : 'text-muted'} />
              <Stat
                value={`${doneCount}${failedCount ? ` / ${failedCount}` : ''}`}
                label={failedCount ? 'hechas / fallidas' : 'hechas'}
                tone={failedCount ? 'text-red-200' : doneCount ? 'text-fg' : 'text-muted'}
              />
            </div>

            <Section title="Descargando" count={downloading.length}>
              {downloading.map((transfer, index) => (
                <TransferRow key={rowKey(transfer, index)} transfer={transfer} onCancel={onCancelTransfer} />
              ))}
            </Section>

            <Section title="En espera" count={waiting.length}>
              {waiting.map((transfer, index) => (
                <TransferRow key={rowKey(transfer, index)} transfer={transfer} onCancel={onCancelTransfer} />
              ))}
            </Section>

            {activeTransfers.length === 0 && (
              <p className="rounded-lg border border-dashed border-line px-3 py-4 text-center text-xs text-muted">
                No hay descargas en curso ni en cola.
              </p>
            )}

            {finished.length > 0 && (
              <details
                open={completedTransfersOpen}
                onToggle={(event) => onToggleCompletedTransfers(event.currentTarget.open)}
                className="group"
              >
                <summary className="flex cursor-pointer list-none items-center justify-between gap-2 rounded-lg px-1 py-1 text-[11px] uppercase tracking-[0.12em] text-dim hover:text-muted [&::-webkit-details-marker]:hidden">
                  <span className="flex items-center gap-2" style={{ fontFamily: FONT_MONO }}>
                    Terminadas recientes
                    <span className="rounded-full border border-line-strong px-1.5 text-[10px] text-muted">{finished.length}</span>
                    {failedCount > 0 && (
                      <span className="rounded-full border border-red-400/40 px-1.5 text-[10px] normal-case tracking-normal text-red-200">
                        {failedCount} con error
                      </span>
                    )}
                  </span>
                  <ChevronDown size={13} className="transition-transform duration-150 group-open:rotate-180" />
                </summary>
                {completedTransfersOpen && (
                  <ul className="mt-1.5 space-y-1.5">
                    {finished.map((transfer, index) => (
                      <TransferRow key={rowKey(transfer, index)} transfer={transfer} />
                    ))}
                  </ul>
                )}
              </details>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
