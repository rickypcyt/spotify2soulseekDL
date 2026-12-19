import { CheckCircle2, Download, Loader2, RotateCcw, X } from 'lucide-react'
import { previewStatusLabel, transferPhase } from '../utils/resultFormat'

/** Texto corto de la fase, para que quepa en el botón (el detalle va en el title). */
function shortPhase(preview) {
  if (preview.state === 'encolando') return { text: 'Pidiendo…', waiting: true }
  const phase = transferPhase(preview.transferState)
  if (phase === 'remote-queue') {
    const place = Number.isInteger(preview.placeInQueue) ? preview.placeInQueue : null
    return { text: place === null ? 'En cola' : place === 0 ? 'Siguiente' : `En cola · ${place}`, waiting: true }
  }
  if (phase === 'local-queue') return { text: 'En espera', waiting: true }
  if (phase === 'requested' || phase === 'connecting') return { text: 'Conectando', waiting: true }
  const percent = Math.round(Number(preview.percent || 0))
  if (phase === 'downloading' || percent > 0) return { text: `${percent}%`, waiting: false, percent }
  return { text: 'Iniciando…', waiting: true }
}

/**
 * Botón de descarga/preview de un resultado de Soulseek.
 * Inactivo: «Descargar». Bajando: fase + progreso + cancelar. Falló: «Reintentar». Terminado: «Descargado».
 */
export default function PreviewButton({ preview, onStart, onCancel, disabled = false, isBest = false }) {
  const transferring = preview && ['encolando', 'descargando'].includes(preview.state)

  if (transferring) {
    const { text, waiting, percent } = shortPhase(preview)
    return (
      <div className="dl-pill" title={previewStatusLabel(preview)} role="status">
        <span
          className={`dl-pill-fill ${waiting ? 'is-waiting' : ''}`}
          style={waiting ? undefined : { width: `${Math.max(percent, 3)}%` }}
          aria-hidden="true"
        />
        <span className="dl-pill-label">
          <Loader2 size={12} className="animate-spin" />
          {text}
        </span>
        <button type="button" onClick={onCancel} className="dl-pill-cancel" title="Cancelar descarga" aria-label="Cancelar descarga">
          <X size={13} strokeWidth={2.4} />
        </button>
      </div>
    )
  }

  if (preview?.error) {
    return (
      <button
        type="button"
        onClick={onStart}
        disabled={disabled}
        title={`Volver a intentarlo. Último error: ${preview.error}`}
        className="result-dl is-retry inline-flex items-center gap-1.5 rounded font-medium"
      >
        <RotateCcw size={12} strokeWidth={2.2} /> Reintentar
      </button>
    )
  }

  if (preview?.state === 'completado') {
    return (
      <button
        type="button"
        onClick={onStart}
        disabled={disabled}
        title="Ya descargado. Pulsa para volver a descargarlo"
        className="result-dl is-done inline-flex items-center gap-1.5 rounded font-medium"
      >
        <CheckCircle2 size={12} strokeWidth={2.2} /> Descargado
      </button>
    )
  }

  return (
    <button
      type="button"
      onClick={onStart}
      disabled={disabled}
      title="Descargar y previsualizar"
      className={`result-dl inline-flex items-center gap-1.5 rounded font-medium ${isBest ? 'is-best' : ''}`}
    >
      <Download size={12} strokeWidth={2.2} /> Descargar
    </button>
  )
}
