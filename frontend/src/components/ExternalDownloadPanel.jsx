import { Cloud, Download, Play, Search, X, Youtube } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useConfirm } from './ConfirmDialog.jsx'
import { apiUrl, request } from '../api/client'
import { FONT_MONO, formatSize } from '../constants'
import LibraryAudioCard from './LibraryAudioCard'
import PlaylistTabBar from './PlaylistTabBar'

// Cada origen: endpoint del backend, textos y carpeta de la biblioteca donde se guarda por defecto.
const SOURCES = {
  youtube: {
    icon: Youtube,
    title: 'YouTube · AIFF',
    description: 'Mejor audio del video en AIFF 16 bits · 44,1 kHz, listo para mixers. Se guarda por defecto en la carpeta «YouTube».',
    placeholder: 'Pega un enlace de YouTube',
    endpoint: '/api/youtube/download',
    folder: 'YouTube',
    searchEndpoint: '/api/youtube/search',
    viewsLabel: 'vistas',
    thumbClass: 'h-[63px] w-28',
    playerClass: 'aspect-video',
    embedUrl: (item) => `https://www.youtube-nocookie.com/embed/${item.id}?autoplay=1&rel=0`,
  },
  soundcloud: {
    icon: Cloud,
    title: 'SoundCloud · AIFF',
    description: 'Tracks y playlists públicas en AIFF 16 bits · 44,1 kHz, listo para mixers. Se guardan por defecto en la carpeta «SoundCloud».',
    placeholder: 'Pega un enlace de SoundCloud',
    endpoint: '/api/soundcloud/download',
    folder: 'SoundCloud',
    searchEndpoint: '/api/soundcloud/search',
    viewsLabel: 'reproducciones',
    thumbClass: 'h-[63px] w-[63px]',
    playerClass: 'h-[166px]',
    embedUrl: (item) =>
      `https://w.soundcloud.com/player/?url=${encodeURIComponent(item.url)}&auto_play=true&visual=false&show_comments=false&color=%23ff5500`,
  },
}

function formatDuration(seconds) {
  if (!seconds && seconds !== 0) return ''
  const s = Math.round(seconds)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = String(s % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`
}

function formatViews(views, label) {
  if (!views) return ''
  if (views >= 1e9) return `${(views / 1e9).toFixed(1)}B ${label}`
  if (views >= 1e6) return `${(views / 1e6).toFixed(1)}M ${label}`
  if (views >= 1e3) return `${Math.round(views / 1e3)}K ${label}`
  return `${views} ${label}`
}

function loadSearchTabs(source) {
  try {
    const saved = JSON.parse(localStorage.getItem(`external_search_tabs_${source}`) || 'null')
    if (saved && Array.isArray(saved.tabs)) return saved
  } catch {}
  return { tabs: [], activeKey: null }
}

// Sección de la barra superior para descargar de YouTube o SoundCloud (yt-dlp en el backend).
export default function ExternalDownloadPanel({
  source,
  active = true,
  onDownloadCompleted,
  localPlaylists = [],
  onSaveTemp,
  onDeleteTemp,
  storedFileStreamUrl,
  storedFileUrl,
  onRevealFile,
  searchRequest,  // { query, tick }: abre (o reutiliza) una pestaña con esa búsqueda
}) {
  const confirm = useConfirm()
  const config = SOURCES[source]
  const [url, setUrl] = useState('')
  const [loading, setLoading] = useState(false)
  const [message, setMessage] = useState('')
  const [downloaded, setDownloaded] = useState(null) // { path, name }
  const [query, setQuery] = useState('')
  const [initialTabs] = useState(() => loadSearchTabs(source))
  // Pestañas de búsqueda, como en Soulseek: { key, query, results, error }.
  const [tabs, setTabs] = useState(initialTabs.tabs)
  const [activeKey, setActiveKey] = useState(initialTabs.activeKey)
  const [searchingKeys, setSearchingKeys] = useState(() => new Set())
  const [playingId, setPlayingId] = useState(null)
  const [downloadingUrl, setDownloadingUrl] = useState(null)
  const tabsRef = useRef(tabs)
  tabsRef.current = tabs
  const searchInputRef = useRef(null)
  const Icon = config.icon
  const activeTab = tabs.find((tab) => tab.key === activeKey) || null
  const results = activeTab?.results || []
  const searchError = activeTab?.error || ''
  const searching = Boolean(activeTab && searchingKeys.has(activeTab.key))

  // Al salir de la pestaña el panel sigue montado: cerrar el reproductor para que no siga sonando.
  useEffect(() => {
    if (!active) setPlayingId(null)
  }, [active])

  useEffect(() => {
    try {
      localStorage.setItem(`external_search_tabs_${source}`, JSON.stringify({ tabs, activeKey }))
    } catch {}
  }, [source, tabs, activeKey])

  function updateTab(key, patch) {
    setTabs((current) => current.map((tab) => (tab.key === key ? { ...tab, ...patch } : tab)))
  }

  function setSearching(key, on) {
    setSearchingKeys((current) => {
      const next = new Set(current)
      if (on) next.add(key)
      else next.delete(key)
      return next
    })
  }

  async function runSearch(key, text) {
    setSearching(key, true)
    updateTab(key, { error: '' })
    try {
      const res = await request(`${config.searchEndpoint}?q=${encodeURIComponent(text)}`)
      const data = await res.json()
      if (data.ok) {
        updateTab(key, { results: data.results || [], error: data.results?.length ? '' : 'Sin resultados' })
      } else {
        updateTab(key, { error: `Error: ${data.error}` })
      }
    } catch {
      updateTab(key, { error: 'Error de red' })
    } finally {
      setSearching(key, false)
    }
  }

  function selectTab(key) {
    const tab = tabsRef.current.find((item) => item.key === key)
    if (!tab) return
    setActiveKey(key)
    setQuery(tab.query)
    setPlayingId(null)
  }

  // Abre una pestaña para el texto; si ya hay una con la misma búsqueda, la reutiliza y la refresca.
  function openSearch(text) {
    const clean = String(text || '').trim()
    if (!clean) return
    setPlayingId(null)
    setQuery(clean)
    const existing = tabsRef.current.find((tab) => tab.query.toLowerCase() === clean.toLowerCase())
    if (existing) {
      setActiveKey(existing.key)
      runSearch(existing.key, existing.query)
      return
    }
    const key = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
    setTabs((current) => [...current, { key, query: clean, results: [], error: '' }])
    setActiveKey(key)
    runSearch(key, clean)
  }

  function closeTab(key) {
    const index = tabsRef.current.findIndex((tab) => tab.key === key)
    const remaining = tabsRef.current.filter((tab) => tab.key !== key)
    setTabs(remaining)
    if (key === activeKey) {
      const next = remaining[Math.min(index, remaining.length - 1)] || null
      setActiveKey(next?.key || null)
      setQuery(next?.query || '')
      setPlayingId(null)
    }
  }

  function newTab() {
    setActiveKey(null)
    setQuery('')
    setPlayingId(null)
    searchInputRef.current?.focus()
  }

  // Búsqueda pedida desde fuera (botones de las trackcards).
  useEffect(() => {
    if (searchRequest?.query) openSearch(searchRequest.query)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchRequest?.tick])

  function handleSearch(event) {
    event.preventDefault()
    openSearch(query)
  }

  function handleSubmit(event) {
    event.preventDefault()
    if (url.trim()) downloadUrl(url.trim())
  }

  async function downloadUrl(targetUrl) {
    if (loading) return
    setLoading(true)
    setDownloadingUrl(targetUrl)
    setMessage('')
    try {
      const res = await request(config.endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: targetUrl }),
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
      setDownloadingUrl(null)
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
            {loading ? 'Descargando…' : 'Descargar AIFF'}
          </button>
        </form>
        {message && <p className="mt-3 text-sm text-muted">{message}</p>}
      </section>

      {config.searchEndpoint && (
        <section className="mb-3 rounded-xl border border-line bg-surface p-4">
          {tabs.length > 0 && (
            <div className="mb-3">
              <PlaylistTabBar
                tabs={tabs.map((tab) => ({ key: tab.key, url: tab.query, name: tab.query }))}
                activeKey={activeKey}
                meta={Object.fromEntries(tabs.map((tab) => [
                  tab.key,
                  { loading: searchingKeys.has(tab.key), trackCount: tab.results?.length || 0 },
                ]))}
                onSelect={selectTab}
                onClose={closeTab}
                onCloseAll={() => {
                  setTabs([])
                  newTab()
                }}
                onRefresh={(key) => {
                  const tab = tabsRef.current.find((item) => item.key === key)
                  if (tab) runSearch(key, tab.query)
                }}
                onNew={newTab}
              />
            </div>
          )}
          <form onSubmit={handleSearch} className="flex flex-col gap-3 sm:flex-row">
            <input
              type="text"
              ref={searchInputRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Buscar por canción y artista…"
              className="w-full rounded-lg border border-line bg-sunken px-3.5 py-3 text-sm text-fg placeholder-dim outline-none transition-colors focus:border-accent/70"
            />
            <button
              type="submit"
              disabled={searching}
              className="flex items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-line bg-sunken px-6 py-3 text-sm font-medium text-fg transition-colors hover:border-accent/70 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Search size={15} />
              {searching ? 'Buscando…' : 'Buscar'}
            </button>
          </form>
          {searchError && <p className="mt-3 text-sm text-muted">{searchError}</p>}

          {results.length > 0 && (
            <ul className="mt-4 flex flex-col gap-2">
              {results.map((video) => {
                const playing = playingId === video.id
                const isDownloading = downloadingUrl === video.url
                return (
                  <li key={video.id} className="rounded-lg border border-line bg-sunken p-2">
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => setPlayingId(playing ? null : video.id)}
                        className={`group relative ${config.thumbClass} flex-shrink-0 overflow-hidden rounded-md bg-line`}
                        title={playing ? 'Cerrar' : 'Ver'}
                      >
                        {video.thumbnail ? (
                          <img src={video.thumbnail} alt="" loading="lazy" className="h-full w-full object-cover" />
                        ) : (
                          <span className="flex h-full w-full items-center justify-center text-muted"><Icon size={20} /></span>
                        )}
                        <span className="absolute inset-0 flex items-center justify-center bg-black/40 opacity-0 transition-opacity group-hover:opacity-100">
                          {playing ? <X size={20} className="text-white" /> : <Play size={20} className="text-white" />}
                        </span>
                        {video.duration != null && (
                          <span className="absolute bottom-1 right-1 rounded bg-black/80 px-1 text-[10px] text-white" style={{ fontFamily: FONT_MONO }}>
                            {formatDuration(video.duration)}
                          </span>
                        )}
                      </button>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium text-fg" title={video.title}>{video.title}</p>
                        <p className="truncate text-xs text-muted">
                          {[video.channel, formatViews(video.views, config.viewsLabel)].filter(Boolean).join(' · ')}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => downloadUrl(video.url)}
                        disabled={loading}
                        className="flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#FFFFFF] px-3 py-2 text-xs font-medium text-surface transition-colors hover:bg-fg disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <Download size={14} />
                        {isDownloading ? 'Descargando…' : 'AIFF'}
                      </button>
                    </div>
                    {playing && (
                      <div className={`mt-2 ${config.playerClass} w-full overflow-hidden rounded-md bg-black`}>
                        <iframe
                          src={config.embedUrl(video)}
                          title={video.title}
                          className="h-full w-full"
                          allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
                          referrerPolicy="strict-origin-when-cross-origin"
                          allowFullScreen
                        />
                      </div>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
        </section>
      )}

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
