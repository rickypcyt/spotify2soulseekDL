import { LoaderCircle, Wand2, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'react-toastify'
import { requestJson } from '../api/client'
import { useConfirm } from './ConfirmDialog.jsx'

const ENDPOINT = '/api/library/metadata/fix'
const POLL_MS = 1000

function summary(job) {
  const parts = [`${job.fixed} arreglados`, `${job.already_ok} ya estaban completos`]
  if (job.no_match) parts.push(`${job.no_match} sin coincidencia segura en Spotify`)
  if (job.unsupported) parts.push(`${job.unsupported} en formatos sin tags`)
  if (job.errors) parts.push(`${job.errors} con error (detalles en el log)`)
  return parts.join(' · ')
}

// Revisa toda la biblioteca y completa título, artista, álbum, portada y demás datos
// desde Spotify en los archivos a los que les falta algo.
export default function MetadataFixButton({ onFinished }) {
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
      if (data.error) toast.error(data.error)
      else if (data.started_at) {
        const text = summary(data)
        if (data.cancelled) toast.info(`Revisión detenida: ${text}`)
        else toast.success(`Metadatos revisados: ${text}`, { autoClose: 10000 })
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

  // Si ya había una revisión en marcha (p. ej. tras recargar la página), se sigue mostrando.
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
      'Se revisarán todas las canciones de la biblioteca. A las que les falte título, artista, álbum o portada se les ' +
        'escribirán los datos de Spotify (también número de pista, año, ISRC, género, sello y remixer). Las que no tengan una ' +
        'coincidencia clara se dejan como están.',
      { title: 'Arreglar metadatos', confirmLabel: 'Empezar', danger: false },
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
          Metadatos {progress}
        </span>
        <button
          type="button"
          onClick={stop}
          title="Detener"
          aria-label="Detener la revisión de metadatos"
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
      title="Completar desde Spotify los tags y portadas que faltan"
      className="flex items-center gap-2 rounded-lg border border-line px-3 py-2 text-sm text-muted transition-colors hover:bg-line hover:text-fg"
    >
      <Wand2 size={15} /> Arreglar metadatos
    </button>
  )
}
