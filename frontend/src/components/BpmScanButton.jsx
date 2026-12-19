import { Activity, LoaderCircle, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'react-toastify'
import { requestJson } from '../api/client'
import { useConfirm } from './ConfirmDialog.jsx'

const ENDPOINT = '/api/library/bpm/scan'
const POLL_MS = 1000

function summary(job) {
  const parts = [`${job.found} calculados (${job.from_deezer} de Deezer, ${job.from_analysis} analizando el audio)`]
  parts.push(`${job.already_ok} ya tenían BPM`)
  if (job.unsupported) parts.push(`${job.unsupported} en formatos sin tags`)
  if (job.errors) parts.push(`${job.errors} con error (detalles en el log)`)
  return parts.join(' · ')
}

// Calcula el BPM de las canciones de la biblioteca que no lo tienen: Deezer por ISRC
// o, si no lo tiene, analizando el audio. El BPM que ya traen los archivos se respeta.
export default function BpmScanButton({ onFinished }) {
  const confirm = useConfirm()
  const [job, setJob] = useState(null)
  const timer = useRef(null)
  const pollRef = useRef(null)
  const running = Boolean(job?.running)

  const schedule = useCallback(() => {
    clearTimeout(timer.current)
    timer.current = setTimeout(() => pollRef.current?.(), POLL_MS)
  }, [])

  const poll = useCallback(async () => {
    try {
      const data = await requestJson(ENDPOINT)
      setJob(data)
      if (data.running) {
        schedule()
        return
      }
      if (data.started_at) {
        const text = summary(data)
        if (data.cancelled) toast.info(`Cálculo de BPM detenido: ${text}`)
        else toast.success(`BPM revisados: ${text}`, { autoClose: 10000 })
      }
      onFinished?.()
    } catch (error) {
      toast.error(`No se pudo consultar el progreso: ${error.message}`)
      setJob(null)
    }
  }, [onFinished, schedule])

  useEffect(() => {
    pollRef.current = poll
  }, [poll])

  useEffect(() => {
    let cancelled = false
    requestJson(ENDPOINT)
      .then((data) => {
        if (cancelled || !data.running) return
        setJob(data)
        schedule()
      })
      .catch(() => {})
    return () => {
      cancelled = true
      clearTimeout(timer.current)
    }
  }, [schedule])

  const start = async () => {
    const ok = await confirm(
      'Se calculará el BPM de las canciones que no lo tengan: primero se busca en Deezer por ISRC y, si no está, ' +
        'se analiza el audio (alrededor de un segundo por canción). Las que ya traen BPM se dejan como están. ' +
        'El rango de BPM se cambia en Ajustes.',
      { title: 'Calcular BPM', confirmLabel: 'Empezar', danger: false },
    )
    if (!ok) return
    try {
      const data = await requestJson(ENDPOINT, { method: 'POST' })
      setJob(data)
      schedule()
    } catch (error) {
      toast.error(`No se pudo empezar: ${error.message}`)
    }
  }

  const stop = async () => {
    try {
      await requestJson(ENDPOINT, { method: 'DELETE' })
    } catch (error) {
      toast.error(`No se pudo detener: ${error.message}`)
    }
  }

  if (running) {
    const total = job.total || 0
    const progress = total ? `${job.processed}/${total}` : 'preparando…'
    return (
      <div className="flex items-center gap-1 rounded-lg border border-line px-2 py-1.5 text-sm text-muted">
        <LoaderCircle size={15} className="animate-spin" />
        <span className="max-w-[16rem] truncate" title={job.current || undefined}>
          BPM {progress}
        </span>
        <button
          type="button"
          onClick={stop}
          title="Detener"
          aria-label="Detener el cálculo de BPM"
          className="flex h-6 w-6 items-center justify-center rounded-md !p-0 text-muted transition-colors hover:bg-line hover:text-fg"
        >
          <X size={14} />
        </button>
      </div>
    )
  }

  return (
    <button
      type="button"
      onClick={start}
      title="Calcular el BPM de las canciones que no lo tienen"
      className="flex items-center gap-2 rounded-lg border border-line px-3 py-2 text-sm text-muted transition-colors hover:bg-line hover:text-fg"
    >
      <Activity size={15} /> Calcular BPM
    </button>
  )
}
