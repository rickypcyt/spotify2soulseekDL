import { ChevronDown, Cloud, Download, Folder, LoaderCircle, Play, RefreshCw, Search, X, Youtube } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'react-toastify'
import { useConfirm } from './ConfirmDialog.jsx'
import { apiUrl, request, requestJson } from '../api/client'
import { FONT_MONO, formatSize } from '../constants'
import { externalJobs, isExternalJobActive, useExternalJobs } from '../utils/externalJobs'
import LibraryAudioCard from './LibraryAudioCard'
import PlaylistSelectModal from './PlaylistSelectModal'
import PlaylistTabBar from './PlaylistTabBar'

// Cada origen: textos, búsqueda y carpeta de la biblioteca donde se guarda por defecto.
const SOURCES = {
  youtube: {
    icon: Youtube,
    title: 'YouTube · AIFF',
    description: 'Mejor audio del video en AIFF 16 bits · 44,1 kHz, listo para mixers. Se guarda por defecto en la carpeta «YouTube».',
    placeholder: 'Pega un enlace de YouTube',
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

const STAGE_LABELS = {
  queued: 'en cola',
  download: 'descargando',
  convert: 'convirtiendo a AIFF',
  save: 'guardando',
}

function externalJobStage(job) {
  return STAGE_LABELS[job.status === 'queued' ? 'queued' : job.stage] || job.stage
}

function loadDestination(source) {
  try {
    return localStorage.getItem(`external_destination_${source}`) || ''
  } catch {
    return ''
  }
}

function JobProgress({ job }) {
  const percent = Math.round(Number(job.percent) || 0)
  const queued = job.status === 'queued'
  return (
    <li className="group rounded-lg border border-line bg-sunken px-3 py-2.5">
      <div className="flex items-center gap-2">
        <LoaderCircle size={14} className={`shrink-0 text-accent ${queued ? '' : 'animate-spin'}`} />
        <span className="min-w-0 flex-1 truncate text-sm text-fg" title={job.title}>{job.title}</span>
        <span className="shrink-0 text-xs tabular-nums text-accent" style={{ fontFamily: FONT_MONO }}>
          {queued ? 'en cola' : `${percent}%`}
        </span>
        <button
          type="button"
          onClick={() => externalJobs.cancel(job.id)}
          title="Cancelar"
          aria-label={`Cancelar ${job.title}`}
          className="btn-icon flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-dim transition-colors hover:text-red-300"
        >
          <X size={13} />
        </button>
      </div>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-line">
        <div
          className={`h-full rounded-full transition-[width] duration-500 ${queued ? 'w-1/4 animate-pulse bg-amber-400/60' : 'bg-accent'}`}
          style={queued ? undefined : { width: `${Math.max(2, Math.min(100, percent))}%` }}
        />
      </div>
      <p className="mt-1 truncate text-[11px] text-dim" style={{ fontFamily: FONT_MONO }}>
        {externalJobStage(job)}{job.folder ? ` · → ${job.folder}` : ' · → temporales'}
      </p>
    </li>
  )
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
  const [message, setMessage] = useState('')
  const [showYtdlpUpdate, setShowYtdlpUpdate] = useState(false)
  const [updatingYtdlp, setUpdatingYtdlp] = useState(false)
  const [isDragging, setIsDragging] = useState(false)
  const [downloaded, setDownloaded] = useState([]) // [{ path, name }] en temporales
  // Carpeta de la biblioteca donde se guarda al terminar ('' = temporales, decidir después).
  const [destination, setDestination] = useState(() => loadDestination(source))
  const [pickerOpen, setPickerOpen] = useState(false)
  const allJobs = useExternalJobs()
  const jobs = useMemo(() => allJobs.filter((job) => job.source === source && isExternalJobActive(job)), [allJobs, source])
  const jobByUrl = useMemo(() => new Map(jobs.map((job) => [job.url, job])), [jobs])
  const destinationOptions = useMemo(
    () => [config.folder, ...localPlaylists.filter((name) => name !== config.folder)],
    [config.folder, localPlaylists],
  )
  const [query, setQuery] = useState('')
  const [initialTabs] = useState(() => loadSearchTabs(source))
  // Pestañas de búsqueda, como en Soulseek: { key, query, results, error }.
  const [tabs, setTabs] = useState(initialTabs.tabs)
  const [activeKey, setActiveKey] = useState(initialTabs.activeKey)
  const [searchingKeys, setSearchingKeys] = useState(() => new Set())
  const [playingId, setPlayingId] = useState(null)
  const tabsRef = useRef(tabs)
  tabsRef.current = tabs
  const searchInputRef = useRef(null)
  const Icon = config.icon
  const activeTab = tabs.find((tab) => tab.key === activeKey) || null
  const results = activeTab?.results || []
  const searchError = activeTab?.error || ''
  const searching = Boolean(activeTab && searchingKeys.has(activeTab.key))

  const reorderTab = useCallback((draggedKey, targetKey) => {
    setTabs((prev) => {
      const draggedIndex = prev.findIndex((t) => t.key === draggedKey)
      const targetIndex = prev.findIndex((t) => t.key === targetKey)
      if (draggedIndex === -1 || targetIndex === -1) return prev

      const newTabs = [...prev]
      const [draggedTab] = newTabs.splice(draggedIndex, 1)
      newTabs.splice(targetIndex, 0, draggedTab)
      return newTabs
    })
  }, [])

  // Al salir de la pestaña el panel sigue montado: cerrar el reproductor para que no siga sonando.
  useEffect(() => {
    if (!active) setPlayingId(null)
  }, [active])

  useEffect(() => {
    try {
      localStorage.setItem(`external_search_tabs_${source}`, JSON.stringify({ tabs, activeKey }))
    } catch {}
  }, [source, tabs, activeKey])

  useEffect(() => {
    try {
      localStorage.setItem(`external_destination_${source}`, destination)
    } catch {}
  }, [source, destination])

  // Al terminar un trabajo de este origen: refrescar la biblioteca y, si quedó en
  // temporales, mostrar su tarjeta para escucharlo y decidir dónde guardarlo.
  const onCompletedRef = useRef(onDownloadCompleted)
  onCompletedRef.current = onDownloadCompleted
  useEffect(() => externalJobs.onFinished((job) => {
    if (job.source !== source) return
    if (job.status === 'done') {
      onCompletedRef.current?.()
      if (job.rel) {
        setDownloaded((current) => [
          { path: job.rel, name: job.rel.split('/').pop() },
          ...current.filter((item) => item.path !== job.rel),
        ])
      }
      setMessage(job.folder
        ? `Guardado en «${job.folder}»: ${job.title}`
        : job.rel ? `Descargado en temporales: ${job.rel}` : `Descargado en temporales: ${job.title}`)
    } else if (job.status === 'error') {
      const errorMsg = job.error || ''
      setMessage(`Error: ${errorMsg}`)
      // Si el error es 403 de YouTube, mostrar botón para actualizar yt-dlp
      setShowYtdlpUpdate(errorMsg.includes('403') || errorMsg.includes('yt-dlp'))
    }
  }), [source])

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
    if (!url.trim()) return
    downloadUrl(url.trim())
    setUrl('')
  }

  // Lanza la descarga en segundo plano: sigue aunque cambies de pestaña.
  async function downloadUrl(targetUrl, title = '') {
    if (jobByUrl.has(targetUrl)) return
    setMessage('')
    try {
      await externalJobs.start(source, targetUrl, { folder: destination, title })
    } catch (err) {
      setMessage(`Error: ${err.message || 'no se pudo iniciar la descarga'}`)
    }
  }

  function removeDownloaded(path) {
    setDownloaded((current) => current.filter((item) => item.path !== path))
  }

  function handleDrop(event) {
    event.preventDefault()
    event.stopPropagation()
    setIsDragging(false)
    const data = event.dataTransfer.getData('text/plain')
    if (data && data.trim()) {
      setUrl(data.trim())
      setTimeout(() => downloadUrl(data.trim()), 100)
    }
  }

  function handleDragOver(event) {
    event.preventDefault()
    event.stopPropagation()
  }

  function handleDragEnter(event) {
    event.preventDefault()
    event.stopPropagation()
    setIsDragging(true)
  }

  function handleDragLeave(event) {
    event.preventDefault()
    event.stopPropagation()
    setIsDragging(false)
  }

  async function updateYtdlp() {
    setUpdatingYtdlp(true)
    try {
      const res = await requestJson('/api/ytdlp/update', { method: 'POST' })
      const data = await res.json()
      if (data.ok) {
        toast.success(data.message || 'yt-dlp actualizado')
        setShowYtdlpUpdate(false)
        setMessage('')
      } else {
        toast.error(data.error || 'No se pudo actualizar yt-dlp')
      }
    } catch (err) {
      toast.error(err.message || 'Error al actualizar yt-dlp')
    } finally {
      setUpdatingYtdlp(false)
    }
  }

  return (
    <>
      <section
        className={`mb-3 rounded-xl border border-line bg-surface p-4 transition-colors ${isDragging ? 'border-accent bg-accent/10' : ''}`}
        onDrop={handleDrop}
        onDragOver={handleDragOver}
        onDragEnter={handleDragEnter}
        onDragLeave={handleDragLeave}
      >
        <div className="mb-4 flex items-center gap-3">
          <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-line text-accent"><Icon size={18} /></span>
          <div>
            <h2 className="text-lg font-semibold text-fg">{config.title}</h2>
            <p className="text-sm text-muted">{config.description}</p>
          </div>
        </div>
        <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted">Guardar en</span>
          <button
            type="button"
            onClick={() => setPickerOpen(true)}
            className="flex max-w-full items-center gap-2 rounded-lg border border-line bg-sunken px-3 py-1.5 text-fg transition-colors hover:border-accent/70"
            title="Elegir carpeta o playlist de destino"
          >
            <Folder size={14} className="shrink-0 text-accent" />
            <span className="truncate">{destination || 'Temporales (decidir después)'}</span>
            <ChevronDown size={13} className="shrink-0 opacity-60" />
          </button>
          {destination && (
            <button
              type="button"
              onClick={() => setDestination('')}
              className="btn-icon !px-2 !py-1 text-xs text-dim hover:text-fg"
            >
              usar temporales
            </button>
          )}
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
            disabled={!url.trim()}
            className="whitespace-nowrap rounded-lg bg-[#FFFFFF] px-6 py-3 text-sm font-medium text-surface transition-colors hover:bg-fg disabled:cursor-not-allowed disabled:opacity-50"
          >
            Descargar AIFF
          </button>
        </form>
        {message && (
          <div className="mt-3 flex items-start gap-2 text-sm">
            <p className="flex-1 text-muted">{message}</p>
            {showYtdlpUpdate && (
              <button
                type="button"
                onClick={updateYtdlp}
                disabled={updatingYtdlp}
                className="flex items-center gap-1.5 rounded-lg border border-line bg-sunken px-3 py-1.5 text-xs font-medium text-fg transition-colors hover:border-accent/70 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <RefreshCw size={13} className={updatingYtdlp ? 'animate-spin' : ''} />
                {updatingYtdlp ? 'Actualizando...' : 'Actualizar yt-dlp'}
              </button>
            )}
          </div>
        )}
        {jobs.length > 0 && (
          <ul className="mt-3 flex flex-col gap-2">
            {jobs.map((job) => <JobProgress key={job.id} job={job} />)}
          </ul>
        )}
      </section>

      <PlaylistSelectModal
        open={pickerOpen}
        playlists={destinationOptions}
        title="¿Dónde guardar las descargas?"
        subtitle={`${config.title} · se mueve a esta carpeta al terminar`}
        allowCreate
        emptyLabel="Temporales (decidir después)"
        onClose={() => setPickerOpen(false)}
        onSelect={(folder) => {
          setDestination(folder || '')
          setPickerOpen(false)
        }}
      />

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
                onReorder={reorderTab}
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
                const job = jobByUrl.get(video.url)
                return (
                  <li key={video.id} className="rounded-lg border border-line bg-sunken p-2">
                    <div className="flex gap-3">
                      <button
                        type="button"
                        onClick={() => setPlayingId(playing ? null : video.id)}
                        className={`group relative shrink-0 overflow-hidden rounded-md bg-line ${playing ? 'w-48 h-32' : config.thumbClass}`}
                        title={playing ? 'Cerrar' : 'Ver'}
                      >
                        {playing ? (
                          <div className="w-full h-full overflow-hidden rounded-md bg-black">
                            <iframe
                              src={config.embedUrl(video)}
                              title={video.title}
                              className="h-full w-full"
                              allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
                              referrerPolicy="strict-origin-when-cross-origin"
                              allowFullScreen
                            />
                          </div>
                        ) : video.thumbnail ? (
                          <img src={video.thumbnail} alt="" loading="lazy" className="h-full w-full object-cover" />
                        ) : (
                          <span className="flex h-full w-full items-center justify-center text-muted"><Icon size={20} /></span>
                        )}
                        {!playing && (
                          <span className="absolute inset-0 flex items-center justify-center bg-black/40 transition-opacity">
                            <Play size={20} className="text-white" />
                          </span>
                        )}
                        {video.duration != null && !playing && (
                          <span className="absolute bottom-1 right-1 rounded bg-black/80 px-1 text-[10px] text-white" style={{ fontFamily: FONT_MONO }}>
                            {formatDuration(video.duration)}
                          </span>
                        )}
                      </button>
                      <div className="min-w-0 flex-1 flex flex-col justify-between">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium text-fg" title={video.title}>{video.title}</p>
                          <p className="truncate text-xs text-muted">
                            {[video.channel, formatViews(video.views, config.viewsLabel)].filter(Boolean).join(' · ')}
                          </p>
                        </div>
                        <div className="mt-2 flex items-center gap-2">
                          {job && job.status === 'running' && (
                            <div className="flex-1 h-1.5 overflow-hidden rounded-full bg-line" title={externalJobStage(job)}>
                              <div
                                className="h-full rounded-full bg-accent transition-[width] duration-500"
                                style={{ width: `${Math.max(2, Math.min(100, job.percent || 0))}%` }}
                              />
                            </div>
                          )}
                          <button
                            type="button"
                            onClick={() => downloadUrl(video.url, video.title)}
                            disabled={Boolean(job)}
                            title={destination ? `Descargar AIFF en «${destination}»` : 'Descargar AIFF en temporales'}
                            className="flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-[#FFFFFF] px-3 py-2 text-xs font-medium text-surface transition-colors hover:bg-fg disabled:cursor-not-allowed disabled:opacity-60"
                            style={job ? { fontFamily: FONT_MONO } : undefined}
                          >
                            {job ? (
                              <>
                                <LoaderCircle size={14} className="animate-spin" />
                                {job.status === 'queued' ? 'cola' : `${Math.round(job.percent || 0)}%`}
                              </>
                            ) : (
                              <>
                                <Download size={14} />
                                AIFF
                              </>
                            )}
                          </button>
                        </div>
                      </div>
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </section>
      )}

      {downloaded.length > 0 && (
        <div className="mt-5 flex w-full flex-col gap-4">
          <p className="text-xs text-muted" style={{ fontFamily: FONT_MONO }}>
            descargado · temporal · se guardará en «{config.folder}»
          </p>
          {downloaded.map((file) => (
            <LibraryAudioCard
              key={file.path}
              file={file}
              streamUrl={storedFileStreamUrl?.('previews', file.path)}
              coverUrl={apiUrl(`/api/library/cover?dir=previews&path=${encodeURIComponent(file.path)}`)}
              onDownload={async (path, playlist) => {
                const ok = await onSaveTemp?.(path, playlist)
                if (ok !== false) removeDownloaded(path)
              }}
              quickSaveLabel={config.folder}
              onQuickSave={async (path) => {
                const ok = await onSaveTemp?.(path, config.folder)
                if (ok !== false) removeDownloaded(path)
              }}
              downloadPlaylists={localPlaylists}
              downloadLabel="guardar en otra carpeta"
              downloadUrl={storedFileUrl?.('previews', file.path)}
              onRevealFile={onRevealFile ? (path) => onRevealFile(path, 'previews') : undefined}
              formatSize={formatSize}
              onDelete={async (path) => {
                if (await confirm(`¿Borrar ${path}?`, { title: 'Borrar archivo', confirmLabel: 'Borrar' })) {
                  onDeleteTemp?.(path)
                  removeDownloaded(path)
                }
              }}
            />
          ))}
        </div>
      )}
    </>
  )
}
