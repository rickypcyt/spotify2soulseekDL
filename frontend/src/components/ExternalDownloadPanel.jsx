import { Cloud, Youtube } from 'lucide-react'
import { useState } from 'react'
import { useConfirm } from './ConfirmDialog.jsx'
import { apiUrl, request } from '../api/client'
import { FONT_MONO, formatSize } from '../constants'
import LibraryAudioCard from './LibraryAudioCard'

// Cada origen: endpoint del backend, textos y carpeta de la biblioteca donde se guarda por defecto.
const SOURCES = {
  youtube: {
    icon: Youtube,
    title: 'YouTube · FLAC',
    description: 'Descarga el audio de un video. Se guarda por defecto en la carpeta «YouTube».',
    placeholder: 'Pega un enlace de YouTube',
    endpoint: '/api/youtube/download',
    folder: 'YouTube',
  },
  soundcloud: {
    icon: Cloud,
    title: 'SoundCloud · FLAC',
    description: 'Descarga tracks y playlists públicas. Se guardan por defecto en la carpeta «SoundCloud».',
    placeholder: 'Pega un enlace de SoundCloud',
    endpoint: '/api/soundcloud/download',
    folder: 'SoundCloud',
  },
}

// Sección de la barra superior para descargar de YouTube o SoundCloud (yt-dlp en el backend).
export default function ExternalDownloadPanel({
  source,
  onDownloadCompleted,
  localPlaylists = [],
  onSaveTemp,
  onDeleteTemp,
  storedFileStreamUrl,
  storedFileUrl,
  onRevealFile,
}) {
  const confirm = useConfirm()
  const config = SOURCES[source]
  const [url, setUrl] = useState('')
  const [loading, setLoading] = useState(false)
  const [message, setMessage] = useState('')
  const [downloaded, setDownloaded] = useState(null) // { path, name }
  const Icon = config.icon

  async function handleSubmit(event) {
    event.preventDefault()
    if (!url.trim()) return
    setLoading(true)
    setMessage('')
    try {
      const res = await request(config.endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url }),
      })
      const data = await res.json()
      if (data.ok) {
        if (data.rel) setDownloaded({ path: data.rel, name: data.rel.split('/').pop() })
        setMessage(`Preview descargado: ${data.rel || data.file}`)
        onDownloadCompleted?.()
      } else {
        setMessage(`Error: ${data.error}`)
      }
    } catch {
      setMessage('Error de red')
    } finally {
      setLoading(false)
    }
  }

  return (
    <>
      <section className="mb-3 rounded-xl border border-line bg-surface p-4">
        <div className="mb-4 flex items-center gap-3">
          <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-line text-accent"><Icon size={18} /></span>
          <div>
            <h2 className="text-lg font-semibold text-fg">{config.title}</h2>
            <p className="text-sm text-muted">{config.description}</p>
          </div>
        </div>
        <form onSubmit={handleSubmit} className="flex flex-col gap-3 sm:flex-row">
          <input
            type="text"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder={config.placeholder}
            className="w-full rounded-lg border border-line bg-sunken px-3.5 py-3 text-sm text-fg placeholder-dim outline-none transition-colors focus:border-accent/70"
            style={{ fontFamily: FONT_MONO }}
          />
          <button
            type="submit"
            disabled={loading}
            className="whitespace-nowrap rounded-lg bg-[#FFFFFF] px-6 py-3 text-sm font-medium text-surface transition-colors hover:bg-fg disabled:cursor-not-allowed disabled:opacity-50"
          >
            {loading ? 'Descargando…' : 'Descargar FLAC'}
          </button>
        </form>
        {message && <p className="mt-3 text-sm text-muted">{message}</p>}
      </section>

      {downloaded && (
        <div className="mt-5 w-full">
          <p className="mb-2 text-xs text-muted" style={{ fontFamily: FONT_MONO }}>
            descargado · temporal · se guardará en «{config.folder}»
          </p>
          <LibraryAudioCard
            file={downloaded}
            streamUrl={storedFileStreamUrl?.('previews', downloaded.path)}
            coverUrl={apiUrl(`/api/library/cover?dir=previews&path=${encodeURIComponent(downloaded.path)}`)}
            onDownload={async (path, playlist) => {
              const ok = await onSaveTemp?.(path, playlist)
              if (ok !== false) setDownloaded(null)
            }}
            quickSaveLabel={config.folder}
            onQuickSave={async (path) => {
              const ok = await onSaveTemp?.(path, config.folder)
              if (ok !== false) setDownloaded(null)
            }}
            downloadPlaylists={localPlaylists}
            downloadLabel="guardar en otra carpeta"
            downloadUrl={storedFileUrl?.('previews', downloaded.path)}
            onRevealFile={onRevealFile ? (path) => onRevealFile(path, 'previews') : undefined}
            formatSize={formatSize}
            onDelete={async (path) => {
              if (await confirm(`¿Borrar ${path}?`, { title: 'Borrar archivo', confirmLabel: 'Borrar' })) {
                onDeleteTemp?.(path)
                setDownloaded(null)
              }
            }}
          />
        </div>
      )}
    </>
  )
}
