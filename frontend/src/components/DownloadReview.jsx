import { useEffect, useRef } from 'react'
import { Check, ChevronRight, Folder, Trash2 } from 'lucide-react'
import AudioPlayer from './AudioPlayer'

/**
 * Revisión de descargas, una a una: escuchar y decidir si se queda o se borra.
 * Teclado: Enter = guardar · Supr = eliminar · → = después.
 */
export default function DownloadReview({ item, position, total, folder, streamUrl, onKeep, onDelete, onLater }) {
  const audioRef = useRef(null)
  const { task, track } = item
  const src = streamUrl(task.path)

  // Empieza a sonar sola al cambiar de canción: así se revisa sin clics.
  useEffect(() => {
    const audio = audioRef.current
    if (!audio) return
    audio.load()
    audio.play().catch(() => {})
  }, [src])

  useEffect(() => {
    const onKey = (event) => {
      const tag = event.target?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || event.target?.isContentEditable) return
      if (event.key === 'Enter') { event.preventDefault(); onKeep() }
      else if (event.key === 'Delete') { event.preventDefault(); onDelete() }
      else if (event.key === 'ArrowRight') { event.preventDefault(); onLater() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onKeep, onDelete, onLater])

  const stop = () => {
    audioRef.current?.pause()
  }

  const fileName = String(task.path || '').split('/').pop()

  return (
    <section className="mb-6 overflow-hidden rounded-xl border border-accent/40 bg-surface">
      <div className="flex items-center justify-between border-b border-line px-5 py-2.5 text-xs text-muted">
        <span>
          <span className="font-semibold text-accent">Descargada</span> · revisa y decide
        </span>
        <span className="tabular-nums">{position} de {total} por revisar</span>
      </div>

      <div className="flex flex-col gap-5 p-5 sm:flex-row sm:items-center">
        {track?.cover_url ? (
          <img src={track.cover_url} alt="" className="h-28 w-28 shrink-0 rounded-lg object-cover" />
        ) : (
          <div className="h-28 w-28 shrink-0 rounded-lg bg-line" />
        )}

        <div className="min-w-0 flex-1">
          <h3 className="truncate text-2xl font-bold tracking-tight text-fg" title={track?.track_name}>
            {track?.track_name || fileName}
          </h3>
          <p className="mt-0.5 truncate text-base text-muted">{track?.artists}</p>
          <p className="mt-2 flex min-w-0 items-center gap-1.5 text-xs text-dim" title={task.path}>
            <Folder size={12} className="shrink-0" />
            <span className="truncate">{folder ? `${folder} / ` : ''}{fileName}</span>
          </p>
          <AudioPlayer key={src} audioRef={audioRef} src={src} preload="auto" className="mt-3" />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 border-t border-line px-5 py-3">
        <button
          type="button"
          onClick={() => { stop(); onKeep() }}
          className="btn-primary !min-h-0 !px-4 !py-2 !text-sm"
          title="Enter"
        >
          <Check size={16} /> Guardar
        </button>
        <button
          type="button"
          onClick={() => { stop(); onDelete() }}
          className="btn-secondary !min-h-0 !px-4 !py-2 !text-sm"
          title="Supr"
        >
          <Trash2 size={15} /> Eliminar
        </button>
        <button
          type="button"
          onClick={() => { stop(); onLater() }}
          className="btn-ghost !min-h-0 !px-3 !py-2 !text-sm"
          title="→"
        >
          Después <ChevronRight size={15} />
        </button>
        <span className="ml-auto hidden text-xs text-dim sm:inline">Enter guardar · Supr eliminar · → después</span>
      </div>
    </section>
  )
}
