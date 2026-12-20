import { useCallback, useEffect, useState } from 'react'
import { ArrowLeft, Cloud, Download, Search, Youtube } from 'lucide-react'
import { requestJson } from '../api/client'
import { FONT_MONO, formatDuration, formatSize } from '../constants'
import FormatBadge from './FormatBadge'

// Vista navegable de una carpeta (Soulseek, YouTube o SoundCloud)
// Grid de dos columnas con cards simples, cada card tiene botones para buscar embed
export default function FolderView({ source, username, directory, query, onBack, onSearchSoulseek, onSearchExternal }) {
  const [state, setState] = useState({ loading: true, error: '', files: [] })
  const [reloadKey, setReloadKey] = useState(0)

  useEffect(() => {
    let cancelled = false
    const loadFolder = async () => {
      setState({ loading: true, error: '', files: [] })
      try {
        let data
        if (source === 'soulseek') {
          data = await requestJson('/api/soulseek/users/directory', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username, directory }),
          })
          setState({ loading: false, error: '', files: data.files || [] })
        } else if (source === 'youtube') {
          data = await requestJson(`/api/youtube/search?q=${encodeURIComponent(query)}`)
          setState({ loading: false, error: '', files: data.results || [] })
        } else if (source === 'soundcloud') {
          data = await requestJson(`/api/soundcloud/search?q=${encodeURIComponent(query)}`)
          setState({ loading: false, error: '', files: data.results || [] })
        }
      } catch (err) {
        if (!cancelled) setState({ loading: false, error: err.message, files: [] })
      }
    }
    loadFolder()
    return () => { cancelled = true }
  }, [source, username, directory, query, reloadKey])

  const folderLabel = source === 'soulseek'
    ? directory.split(/[\\/]/).filter(Boolean).slice(-2).join(' / ')
    : query

  const sourceIcon = source === 'youtube' ? Youtube : source === 'soundcloud' ? Cloud : null

  const searchQuery = (track) => {
    if (source === 'soulseek') {
      return track.filename
    }
    return track.title
  }

  return (
    <div className="flex min-h-0 flex-col gap-4">
      {/* Header con botón atrás */}
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={onBack}
          className="btn-icon flex h-9 w-9 items-center justify-center rounded-lg border border-line text-muted hover:text-fg"
          title="Volver a carpetas"
        >
          <ArrowLeft size={16} />
        </button>
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-lg font-semibold text-fg">{folderLabel}</h2>
          <p className="text-xs text-muted">
            {source === 'soulseek' ? `@${username}` : `${source === 'youtube' ? 'YouTube' : 'SoundCloud'}`}
          </p>
        </div>
        {sourceIcon && <sourceIcon size={20} className="text-accent" />}
      </div>

      {/* Estado de carga/error */}
      {state.loading && <p className="text-sm text-muted">Cargando…</p>}
      {state.error && <p className="text-sm text-red-300">Error: {state.error}</p>}
      {!state.loading && !state.error && state.files.length === 0 && (
        <p className="text-sm text-muted">No se encontraron archivos.</p>
      )}

      {/* Grid de dos columnas con cards */}
      {!state.loading && !state.error && state.files.length > 0 && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-2 xl:grid-cols-3">
          {state.files.map((item, index) => {
            const title = source === 'soulseek' ? item.filename : item.title
            const subtitle = source === 'soulseek'
              ? `${formatSize(item.size)}`
              : `${item.channel || ''} ${item.views ? `· ${item.views}` : ''}`
            const ext = source === 'soulseek'
              ? title.split('.').pop()?.toUpperCase() || ''
              : 'MP3'
            const query = searchQuery(item)

            return (
              <div key={index} className="rounded-lg border border-line bg-sunken p-3 hover:border-line-strong transition-colors">
                <div className="mb-2">
                  <p className="truncate text-sm font-medium text-fg" title={title}>{title}</p>
                  <p className="truncate text-xs text-muted">{subtitle}</p>
                </div>
                <div className="flex items-center gap-2">
                  <FormatBadge ext={ext} size="sm" />
                  <div className="flex-1" />
                  {source === 'soulseek' && (
                    <button
                      type="button"
                      onClick={() => onSearchSoulseek(query)}
                      title="Buscar en Soulseek"
                      className="btn-icon flex h-8 w-8 items-center justify-center rounded-lg !p-0 text-muted hover:text-fg"
                    >
                      <Search size={14} />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onSearchExternal('youtube', query)}
                    title="Buscar en YouTube"
                    className="btn-icon flex h-8 w-8 items-center justify-center rounded-lg !p-0 text-muted hover:text-red-300"
                  >
                    <Youtube size={14} />
                  </button>
                  <button
                    type="button"
                    onClick={() => onSearchExternal('soundcloud', query)}
                    title="Buscar en SoundCloud"
                    className="btn-icon flex h-8 w-8 items-center justify-center rounded-lg !p-0 text-muted hover:text-orange-300"
                  >
                    <Cloud size={14} />
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
