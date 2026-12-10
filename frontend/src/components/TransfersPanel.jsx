import { ChevronDown } from 'lucide-react'
import TransferRow from './TransferRow'
import { FONT_MONO } from '../constants'

export default function TransfersPanel({
  diagnostics,
  activeTransfers,
  completedTransfers,
  completedTransfersOpen,
  onToggleCompletedTransfers,
  onCancelTransfer,
  embedded = false,
}) {
  return (
    <div className={embedded ? 'flex w-full min-w-0 flex-col' : 'flex h-full w-full min-w-0 flex-col rounded-lg border border-line'}>
      <div className={`${embedded ? 'hidden' : 'flex'} items-center justify-between border-b border-line px-3 py-2`}>
        <h2 className="text-xs text-muted">descargas en curso y en cola</h2>
        <span className="rounded-full border border-line-strong px-2 py-0.5 text-[10px] text-fg" style={{ fontFamily: FONT_MONO }}>
          {activeTransfers.length}
        </span>
      </div>
      <div className={embedded ? 'min-h-0 flex-1 text-sm text-fg' : 'min-h-0 flex-1 overflow-y-auto bg-sunken p-3 text-[11px] text-fg'}>
        {!diagnostics ? (
          <p className="text-muted" style={{ fontFamily: FONT_MONO }}>cargando…</p>
        ) : (
          <div className="space-y-3">
            {activeTransfers.length > 0 && (
              <div>
                <p className="mb-1 text-muted" style={{ fontFamily: FONT_MONO }}>slskd · activos</p>
                <div className="space-y-1">
                  {activeTransfers.map((transfer, index) => (
                    <TransferRow key={`${transfer.username}-${transfer.filename}-${index}`} transfer={transfer} index={index} onCancel={onCancelTransfer} />
                  ))}
                </div>
              </div>
            )}
            {completedTransfers.length > 0 && (
              <details
                open={completedTransfersOpen}
                onToggle={(event) => onToggleCompletedTransfers(event.currentTarget.open)}
                className="group rounded border border-line bg-surface"
              >
                <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-2 py-1.5 text-muted [&::-webkit-details-marker]:hidden">
                  <span className="flex items-center gap-2" style={{ fontFamily: FONT_MONO }}>
                    <span>slskd · finalizados</span>
                    <span className="rounded-full border border-line-strong px-1.5 py-0.5 text-[10px] text-fg">{completedTransfers.length}</span>
                  </span>
                  <ChevronDown size={13} className="transition-transform duration-150 group-open:rotate-180" />
                </summary>
                {completedTransfersOpen && (
                  <div className="space-y-1 border-t border-line px-2 py-1.5">
                    {completedTransfers.map((transfer, index) => (
                      <TransferRow key={`${transfer.username}-${transfer.filename}-${index}`} transfer={transfer} index={index} completed onCancel={onCancelTransfer} />
                    ))}
                  </div>
                )}
              </details>
            )}
            {activeTransfers.length === 0 && completedTransfers.length === 0 && (
              <p className="text-muted" style={{ fontFamily: FONT_MONO }}>sin descargas en curso</p>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
