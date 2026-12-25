import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { FileUp, X } from 'lucide-react'
import { parseTrackList, readListFile } from '../utils/listImport'

const PREVIEW_COUNT = 5
const MAX_FILE_BYTES = 5 * 1024 * 1024
const fieldClass = 'w-full rounded-lg border border-line bg-bg px-3.5 py-2.5 text-sm text-fg placeholder-dim outline-none transition-colors focus:border-accent/70'

/** Pegar una lista de canciones o cargar un CSV. Se monta solo mientras está abierto. */
export default function ImportListModal({ onClose, onImport }) {
  const [name, setName] = useState('')
  const [text, setText] = useState('')
  const [fileError, setFileError] = useState('')
  const { tracks, skipped, duplicates } = useMemo(() => parseTrackList(text), [text])

  useEffect(() => {
    const onKey = (event) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const loadFile = async (file) => {
    if (!file) return
    setFileError('')
    if (file.size > MAX_FILE_BYTES) {
      setFileError('El archivo es demasiado grande para ser una lista de canciones.')
      return
    }
    try {
      setText(await readListFile(file))
      setName((current) => current || file.name.replace(/\.[^.]+$/, '').replace(/_/g, ' ').trim())
    } catch {
      setFileError('No se pudo leer el archivo.')
    }
  }

  const submit = (event) => {
    event.preventDefault()
    if (tracks.length > 0) onImport({ name: name.trim() || 'Lista importada', tracks })
  }

  const notes = [
    duplicates ? `${duplicates} repetida(s)` : '',
    skipped ? `${skipped} línea(s) sin título o con solo un enlace` : '',
  ].filter(Boolean).join(' · ')

  return createPortal(
    <div
      className="fixed inset-0 z-[300] flex items-end justify-center bg-[#000000]/70 backdrop-blur-sm sm:items-center sm:p-4"
    >
      <form
        role="dialog"
        aria-modal="true"
        aria-label="Importar lista de canciones"
        onSubmit={submit}
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => {
          if (!event.dataTransfer.files.length) return
          event.preventDefault()
          loadFile(event.dataTransfer.files[0])
        }}
        className="flex max-h-[90vh] w-full flex-col overflow-y-auto rounded-t-2xl border border-line bg-surface p-6 shadow-[0_24px_64px_rgba(0,0,0,0.6)] sm:max-w-xl sm:rounded-2xl"
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <h3 className="text-lg font-semibold text-fg">Importar lista</h3>
            <p className="mt-1 text-sm text-muted">
              Sin cuenta de Spotify: pega una canción por línea (artista - canción) o carga un CSV exportado de otro servicio.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="btn-icon flex h-9 w-9 shrink-0 items-center justify-center rounded-lg !p-0 text-muted transition-colors hover:bg-line hover:text-fg"
          >
            <X size={18} />
          </button>
        </div>

        <label className="mt-4 block text-sm font-medium text-fg">
          Nombre de la lista
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Lista importada"
            className={`${fieldClass} mt-1.5`}
          />
        </label>
        <p className="mt-1.5 text-xs text-muted">Las descargas se guardan en una carpeta con este nombre.</p>

        <label className="mt-4 block text-sm font-medium text-fg">
          Canciones
          <textarea
            value={text}
            onChange={(event) => setText(event.target.value)}
            rows={8}
            autoFocus
            spellCheck={false}
            placeholder={'Artista - Canción\nOtro artista - Otra canción'}
            className={`${fieldClass} mt-1.5 resize-y font-mono`}
          />
        </label>

        <label className="mt-3 flex cursor-pointer items-center justify-center gap-2 rounded-lg border border-line px-4 py-2.5 text-sm text-fg transition-colors focus-within:border-accent/70 hover:bg-line">
          <FileUp size={16} /> Cargar archivo CSV o TXT
          <input
            type="file"
            accept=".csv,.tsv,.txt,text/csv,text/plain"
            className="sr-only"
            onChange={(event) => {
              loadFile(event.target.files[0])
              event.target.value = '' // permite volver a elegir el mismo archivo
            }}
          />
        </label>
        {fileError && <p role="alert" className="mt-2 text-sm text-red-300">{fileError}</p>}

        {tracks.length > 0 && (
          <div className="mt-4 rounded-lg border border-line bg-bg px-3.5 py-3 text-sm">
            <ul className="space-y-1">
              {tracks.slice(0, PREVIEW_COUNT).map((track) => (
                <li key={track.search_query} className="truncate text-fg">
                  {track.track_name}
                  {track.artists && <span className="text-muted"> · {track.artists}</span>}
                </li>
              ))}
            </ul>
            {tracks.length > PREVIEW_COUNT && <p className="mt-1 text-xs text-muted">y {tracks.length - PREVIEW_COUNT} más</p>}
          </div>
        )}
        {notes && <p className="mt-2 text-xs text-muted">Se omiten: {notes}.</p>}

        <button
          type="submit"
          disabled={tracks.length === 0}
          className="mt-5 rounded-lg bg-[#FFFFFF] px-6 py-3 text-sm font-medium text-surface transition-colors hover:bg-fg disabled:cursor-not-allowed disabled:opacity-50"
        >
          {tracks.length > 0 ? `Importar ${tracks.length} ${tracks.length === 1 ? 'canción' : 'canciones'}` : 'Importar'}
        </button>
      </form>
    </div>,
    document.body,
  )
}
