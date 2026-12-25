import AudioPlayer from './AudioPlayer'
import { Check, Cloud, Disc, Download, ExternalLink, Folder, FolderInput, FolderOpen, Link2, ListMusic, LoaderCircle, Play, RefreshCw, Search, Trash2, X, Youtube } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { toast } from 'react-toastify'
import { useConfirm } from './ConfirmDialog.jsx'
import { request, requestJson } from '../api/client'
import { FONT_MONO } from '../constants'
import { externalJobs, isExternalJobActive, useExternalJobs } from '../utils/externalJobs'
import PlaylistSelectModal from './PlaylistSelectModal'
import PlaylistTabBar from './PlaylistTabBar'
import { parseExternalPlaylist } from '../utils/externalPlaylist'

const youtubeIdOf = (url) => String(url || '').match(/(?:[?&]v=|youtu\.be\/|shorts\/|embed\/|live\/)([\w-]{11})/)?.[1] || ''

// Cada origen: textos, búsqueda y carpeta de la biblioteca donde se guarda por defecto.
const SOURCES = {
  youtube: {
    icon: Youtube,
    title: 'YouTube · AIFF',
    description: 'Pega el enlace de un video para descargarlo, el de una playlist para ver sus canciones, o escribe para buscar. Mejor audio del video en AIFF 16 bits · 44,1 kHz.',
    placeholder: 'Enlace de YouTube, o artista - canción',
    folder: 'YouTube',
    searchEndpoint: '/api/youtube/search',
    viewsLabel: 'vistas',
    isLink: (text) => /^https?:\/\//i.test(text) || /(youtube\.com|youtu\.be)\//i.test(text),
    itemFromLink: (url) => {
      const id = youtubeIdOf(url)
      return { id: id || url, url, thumbnail: id ? `https://i.ytimg.com/vi/${id}/hqdefault.jpg` : '' }
    },
    embedUrl: (item) => `https://www.youtube-nocookie.com/embed/${youtubeIdOf(item.url) || item.id}?autoplay=1&rel=0`,
  },
  soundcloud: {
    icon: Cloud,
    title: 'SoundCloud · AIFF',
    description: 'Pega un enlace (track o perfil) para descargarlo, el de una playlist para ver sus canciones, o escribe para buscar temas y playlists. AIFF 16 bits · 44,1 kHz.',
    placeholder: 'Enlace de SoundCloud, o artista - canción',
    folder: 'SoundCloud',
    searchEndpoint: '/api/soundcloud/search',
    viewsLabel: 'reproducciones',
    isLink: (text) => /^https?:\/\//i.test(text) || /soundcloud\.com\//i.test(text),
    itemFromLink: (url) => ({ id: url, url, thumbnail: '' }),
    embedUrl: (item) =>
      `https://w.soundcloud.com/player/?url=${encodeURIComponent(item.url)}&auto_play=true&visual=true&show_comments=false&color=%23ff5500`,
  },
  // Solo búsqueda: Bandcamp bloquea la descarga automática. Se escucha con su
  // reproductor oficial y se abre la página para comprarlo en calidad completa.
  bandcamp: {
    icon: Disc,
    title: 'Bandcamp',
    description: 'Busca temas y álbumes, escúchalos con el reproductor de Bandcamp y ábrelos allí para comprarlos en calidad completa (FLAC, WAV, AIFF).',
    placeholder: 'artista - canción o álbum',
    folder: 'Bandcamp',
    searchOnly: true,
    searchEndpoint: '/api/bandcamp/search',
    isLink: () => false,
    embedUrl: (item) =>
      `https://bandcamp.com/EmbeddedPlayer/${item.kind === 'album' ? 'album' : 'track'}=${item.bandcamp_id}/size=large/bgcol=333333/linkcol=ffffff/minimal=true/transparent=true/`,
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
  if (!views || !label) return ''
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

function loadStored(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key) || 'null') ?? fallback
  } catch {
    return fallback
  }
}

function saveStored(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {}
}

function loadSearchTabs(source) {
  const saved = loadStored(`external_search_tabs_${source}`, null)
  if (saved && Array.isArray(saved.tabs)) return saved
  return { tabs: [], activeKey: null }
}

function ProgressBar({ job }) {
  const percent = Math.round(Number(job.percent) || 0)
  const queued = job.status === 'queued'
  return (
    <div className="flex items-center gap-2">
      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-line" title={externalJobStage(job)}>
        <div
          className={`h-full rounded-full transition-[width] duration-500 ${queued ? 'w-1/4 animate-pulse bg-amber-400/60' : 'bg-accent'}`}
          style={queued ? undefined : { width: `${Math.max(2, Math.min(100, percent))}%` }}
        />
      </div>
      <span className="shrink-0 text-xs tabular-nums text-accent" style={{ fontFamily: FONT_MONO }}>
        {queued ? 'en cola' : `${externalJobStage(job)} ${percent}%`}
      </span>
      <button
        type="button"
        onClick={() => externalJobs.cancel(job.id)}
        title="Cancelar"
        aria-label={`Cancelar ${job.title || 'descarga'}`}
        className="btn-icon flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-dim transition-colors hover:text-red-300"
      >
        <X size={13} />
      </button>
    </div>
  )
}

/**
 * Una card por video/track: reproductor arriba (la miniatura hasta darle a play),
 * título debajo y, debajo, los botones. Al terminar la descarga la misma card queda
 * marcada como descargada y ofrece guardarla en una carpeta o borrarla.
 */
function MediaCard({ item, config, playing, onTogglePlay, job, done, audioSrc, onDownload, onSave, onSaveElsewhere, onReveal, onDelete, onDismiss, onOpenPlaylist }) {
  const Icon = config.icon
  const inTemp = Boolean(done && !done.folder && done.rel)
  const isList = item.kind === 'playlist' || (item.kind === 'album' && !config.searchOnly)
  const countLabel = item.track_count ? `${item.track_count} ${item.track_count === 1 ? 'tema' : 'temas'}` : ''
  const meta = [
    item.kind === 'album' ? 'álbum' : item.kind === 'playlist' ? 'playlist' : null,
    countLabel,
    item.channel,
    formatViews(item.views, config.viewsLabel),
  ].filter(Boolean).join(' · ')
  const secondary = 'flex items-center justify-center gap-1.5 rounded-lg border border-line px-3 py-2 text-xs text-fg transition-colors hover:bg-line'
  const primary = 'flex items-center justify-center gap-1.5 rounded-lg bg-[#FFFFFF] px-3 py-2 text-xs font-medium text-surface transition-colors hover:bg-fg'

  return (
    <li className={`flex flex-col overflow-hidden rounded-xl border bg-sunken transition-colors ${done ? 'border-emerald-500/50' : 'border-line'}`}>
      <div className="relative aspect-video w-full bg-black">
        {playing ? (
          <iframe
            src={config.embedUrl(item)}
            title={item.title || item.url}
            className="absolute inset-0 h-full w-full"
            allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
            referrerPolicy="strict-origin-when-cross-origin"
            allowFullScreen
          />
        ) : (
          <button
            type="button"
            onClick={onTogglePlay}
            className="group absolute inset-0 flex items-center justify-center"
            title="Reproducir aquí"
            aria-label={`Reproducir ${item.title || item.url}`}
          >
            {item.thumbnail ? (
              <img src={item.thumbnail} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-cover" />
            ) : (
              <Icon size={40} className="text-muted" />
            )}
            <span className="absolute inset-0 bg-black/20 transition-colors group-hover:bg-black/45" />
            <span className="relative flex h-14 w-14 items-center justify-center rounded-full bg-black/70 text-white transition-transform group-hover:scale-110">
              <Play size={24} fill="currentColor" strokeWidth={0} className="translate-x-0.5" />
            </span>
            {item.duration != null && (
              <span className="absolute bottom-2 right-2 rounded bg-black/80 px-1.5 py-0.5 text-[11px] text-white" style={{ fontFamily: FONT_MONO }}>
                {formatDuration(item.duration)}
              </span>
            )}
          </button>
        )}
        {done ? (
          <span className="pointer-events-none absolute left-2 top-2 flex items-center gap-1 rounded-full bg-emerald-600/90 px-2 py-0.5 text-[11px] font-medium text-white">
            <Check size={12} /> Descargado
          </span>
        ) : isList && !playing && (
          <span className="pointer-events-none absolute left-2 top-2 flex items-center gap-1 rounded-full bg-black/80 px-2 py-0.5 text-[11px] font-medium text-white">
            <ListMusic size={12} /> {item.kind === 'album' ? 'Álbum' : 'Playlist'}{countLabel ? ` · ${countLabel}` : ''}
          </span>
        )}
        {onDismiss && (
          <button
            type="button"
            onClick={onDismiss}
            title="Quitar de la lista"
            aria-label="Quitar de la lista"
            className="absolute right-2 top-2 flex h-7 w-7 items-center justify-center rounded-full bg-black/70 text-white transition-colors hover:bg-black"
          >
            <X size={14} />
          </button>
        )}
      </div>

      <div className="flex flex-1 flex-col gap-3 p-3">
        <div className="min-w-0">
          <p className="line-clamp-2 text-sm font-medium text-fg" title={item.title || item.url}>{item.title || item.url}</p>
          {meta && <p className="mt-0.5 truncate text-xs text-muted">{meta}</p>}
          {done && (
            <p className="mt-1 truncate text-xs text-emerald-400" style={{ fontFamily: FONT_MONO }}>
              {done.folder ? `guardado en «${done.folder}»` : 'en temporales · elige dónde guardarlo'}
            </p>
          )}
        </div>
        {/* Escuchar lo descargado (el AIFF final), sin ir a la biblioteca. */}
        {done && audioSrc && !job && <AudioPlayer size="sm" src={audioSrc} />}

        <div className="mt-auto flex flex-col gap-2">
          {onOpenPlaylist && (
            <button type="button" onClick={onOpenPlaylist} title="Ver las canciones para buscarlas en Soulseek o bajarlas una a una" className={secondary}>
              <ListMusic size={14} /> Ver canciones
            </button>
          )}
          {config.searchOnly ? (
            <a href={item.url} target="_blank" rel="noreferrer" title="Abrir en Bandcamp para escuchar o comprar" className={primary}>
              <ExternalLink size={14} /> Abrir en {config.title}
            </a>
          ) : job ? (
            <ProgressBar job={job} />
          ) : inTemp ? (
            <>
              <button type="button" onClick={() => onSave(config.folder)} className={primary}>
                <Folder size={14} /> Guardar en «{config.folder}»
              </button>
              <div className="grid grid-cols-[1fr_auto_auto] gap-2">
                <button type="button" onClick={onSaveElsewhere} className={secondary}>
                  <FolderInput size={14} /> Otra carpeta…
                </button>
                {onReveal ? (
                  <button type="button" onClick={onReveal} title="Mostrar en el explorador" aria-label="Mostrar en el explorador" className={secondary}>
                    <FolderOpen size={14} />
                  </button>
                ) : <span />}
                <button type="button" onClick={onDelete} title="Borrar archivo" aria-label="Borrar archivo" className={`${secondary} hover:!border-red-400/60 hover:!text-red-300`}>
                  <Trash2 size={14} />
                </button>
              </div>
            </>
          ) : done ? (
            <button type="button" onClick={onDownload} className={secondary} title="Volver a descargar">
              <RefreshCw size={13} /> Descargar otra vez
            </button>
          ) : (
            <button
              type="button"
              onClick={onDownload}
              title={isList ? 'Descargar todos los temas en AIFF · se guardan en una carpeta con el nombre de la lista' : 'Descargar AIFF · al terminar eliges la carpeta'}
              className={primary}
            >
              <Download size={14} /> {isList ? `Descargar ${item.kind === 'album' ? 'álbum' : 'playlist'}${countLabel ? ` (${countLabel})` : ''}` : 'Descargar AIFF'}
            </button>
          )}
        </div>
      </div>
    </li>
  )
}

// Sección de la barra superior para YouTube o SoundCloud (descarga con yt-dlp en el backend) y Bandcamp (solo búsqueda).
export default function ExternalDownloadPanel({
  source,
  active = true,
  onDownloadCompleted,
  localPlaylists = [],
  onSaveTemp,
  onDeleteTemp,
  onRevealFile,
  onOpenPlaylist,  // (url, nombre) => abre las canciones de esa playlist en una pestaña
  storedFileStreamUrl,
  searchRequest,  // { query, tick }: abre (o reutiliza) una pestaña con esa búsqueda
  tabSlot,        // elemento de la barra superior donde van las pestañas de búsqueda
}) {
  const confirm = useConfirm()
  const config = SOURCES[source]
  const canDownload = !config.searchOnly
  const [message, setMessage] = useState('')
  const [showYtdlpUpdate, setShowYtdlpUpdate] = useState(false)
  const [updatingYtdlp, setUpdatingYtdlp] = useState(false)
  const [isDragging, setIsDragging] = useState(false)
  const [saveTarget, setSaveTarget] = useState(null) // url de la card que se guarda en otra carpeta
  // Lo ya descargado, por url: { rel, folder }. Así la card queda marcada aunque recargues.
  const [doneByUrl, setDoneByUrl] = useState(() => loadStored(`external_done_${source}`, {}))
  // Cards de enlaces pegados (no vienen de una búsqueda).
  const [linkItems, setLinkItems] = useState(() => loadStored(`external_links_${source}`, []))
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
  const [playingUrl, setPlayingUrl] = useState(null)
  const tabsRef = useRef(tabs)
  tabsRef.current = tabs
  const searchInputRef = useRef(null)
  const Icon = config.icon
  const activeTab = tabs.find((tab) => tab.key === activeKey) || null
  const results = activeTab?.results || []
  const searchError = activeTab?.error || ''
  const searching = Boolean(activeTab && searchingKeys.has(activeTab.key))
  const inputIsLink = canDownload && config.isLink(query.trim())
  const inputPlaylist = inputIsLink ? parseExternalPlaylist(query) : null
  // Un video abierto dentro de una playlist se descarga; la playlist se ofrece aparte.
  const loadsPlaylist = Boolean(inputPlaylist && !inputPlaylist.single)
  const shownUrls = useMemo(
    () => new Set([...linkItems.map((item) => item.url), ...results.map((item) => item.url)]),
    [linkItems, results],
  )
  const orphanJobs = jobs.filter((job) => !shownUrls.has(job.url))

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
    if (!active) setPlayingUrl(null)
  }, [active])

  useEffect(() => saveStored(`external_search_tabs_${source}`, { tabs, activeKey }), [source, tabs, activeKey])
  useEffect(() => saveStored(`external_done_${source}`, doneByUrl), [source, doneByUrl])
  useEffect(() => saveStored(`external_links_${source}`, linkItems), [source, linkItems])

  const markDone = useCallback((url, info) => {
    setDoneByUrl((current) => {
      const next = { ...current }
      if (info) next[url] = info
      else delete next[url]
      return next
    })
  }, [])

  // Al terminar un trabajo de este origen: refrescar la biblioteca y marcar su card.
  const onCompletedRef = useRef(onDownloadCompleted)
  onCompletedRef.current = onDownloadCompleted
  useEffect(() => externalJobs.onFinished((job) => {
    if (job.source !== source) return
    if (job.status === 'done') {
      onCompletedRef.current?.()
      markDone(job.url, {
        folder: job.folder || '',
        rel: job.folder ? null : job.rel || null,
        // Guardado directo en una carpeta: ruta en la biblioteca (de una lista, el primer tema).
        path: job.folder ? job.saved?.[0] || null : null,
      })
      // Las cards de enlace pegado no saben el título hasta que termina.
      if (job.title) {
        setLinkItems((current) => current.map((item) => (item.url === job.url && !item.title ? { ...item, title: job.title } : item)))
      }
    } else if (job.status === 'error') {
      const errorMsg = job.error || ''
      setMessage(`Error: ${errorMsg}`)
      // Si el error es 403 de YouTube, mostrar botón para actualizar yt-dlp
      setShowYtdlpUpdate(errorMsg.includes('403') || errorMsg.includes('yt-dlp'))
    }
  }), [source, markDone])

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
    setPlayingUrl(null)
  }

  // Abre una pestaña para el texto; si ya hay una con la misma búsqueda, la reutiliza y la refresca.
  function openSearch(text) {
    const clean = String(text || '').trim()
    if (!clean) return
    setPlayingUrl(null)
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
      setPlayingUrl(null)
    }
  }

  function newTab() {
    setActiveKey(null)
    setQuery('')
    setPlayingUrl(null)
    searchInputRef.current?.focus()
  }

  // Búsqueda pedida desde fuera (botones de las trackcards).
  useEffect(() => {
    if (searchRequest?.query) openSearch(searchRequest.query)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchRequest?.tick])

  // Lanza la descarga en segundo plano: sigue aunque cambies de pestaña.
  async function downloadUrl(targetUrl, title = '') {
    if (!canDownload || jobByUrl.has(targetUrl)) return
    setMessage('')
    setShowYtdlpUpdate(false)
    try {
      await externalJobs.start(source, targetUrl, { title })
      markDone(targetUrl, null)
    } catch (err) {
      setMessage(`Error: ${err.message || 'no se pudo iniciar la descarga'}`)
    }
  }

  // Enlace pegado: su propia card arriba y empieza a descargarse.
  function downloadLink(link) {
    const url = link.trim()
    if (!url || !canDownload) return
    const fromResults = results.find((item) => item.url === url)
    const item = fromResults || { ...config.itemFromLink(url), title: '' }
    if (!fromResults) setLinkItems((current) => [item, ...current.filter((entry) => entry.url !== url)])
    downloadUrl(url, item.title)
  }

  function handleSubmit(event) {
    event.preventDefault()
    const text = query.trim()
    if (!text) return
    if (loadsPlaylist) {
      onOpenPlaylist?.(inputPlaylist.url)
      setQuery('')
    } else if (inputIsLink) {
      downloadLink(text)
      setQuery('')
    } else {
      openSearch(text)
    }
  }

  async function saveTemp(url, folder) {
    const info = doneByUrl[url]
    if (!info?.rel) return
    const result = await onSaveTemp?.(info.rel, folder)
    if (result !== false) markDone(url, { folder: folder || 'Biblioteca', rel: null, path: typeof result === 'string' ? result : null })
  }

  async function deleteTemp(url) {
    const info = doneByUrl[url]
    if (!info?.rel) return
    if (!(await confirm(`¿Borrar ${info.rel}?`, { title: 'Borrar archivo', confirmLabel: 'Borrar' }))) return
    onDeleteTemp?.(info.rel)
    markDone(url, null)
  }

  function handleDrop(event) {
    event.preventDefault()
    event.stopPropagation()
    setIsDragging(false)
    const data = event.dataTransfer.getData('text/plain')
    if (!data?.trim()) return
    const playlist = parseExternalPlaylist(data)
    if (playlist && !playlist.single) onOpenPlaylist?.(playlist.url)
    else downloadLink(data)
  }

  function handleDrag(event, dragging) {
    event.preventDefault()
    event.stopPropagation()
    if (dragging !== undefined) setIsDragging(dragging)
  }

  async function updateYtdlp() {
    setUpdatingYtdlp(true)
    try {
      const data = await requestJson('/api/ytdlp/update', { method: 'POST' })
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

  const renderCard = (item, { dismissible = false } = {}) => {
    const job = jobByUrl.get(item.url)
    const done = job ? null : doneByUrl[item.url]
    const audioSrc = !storedFileStreamUrl || !done
      ? null
      : done.rel
        ? storedFileStreamUrl('previews', done.rel)
        : done.path
          ? storedFileStreamUrl('downloads', done.path)
          : null
    return (
      <MediaCard
        key={item.url}
        item={item}
        config={config}
        playing={playingUrl === item.url}
        onTogglePlay={() => setPlayingUrl(playingUrl === item.url ? null : item.url)}
        job={job}
        done={done}
        audioSrc={audioSrc}
        onDownload={() => downloadUrl(item.url, item.title)}
        onSave={(folder) => saveTemp(item.url, folder)}
        onSaveElsewhere={() => setSaveTarget(item.url)}
        onReveal={onRevealFile && done?.rel ? () => onRevealFile(done.rel) : undefined}
        onDelete={() => deleteTemp(item.url)}
        onOpenPlaylist={canDownload && onOpenPlaylist && parseExternalPlaylist(item.url)?.single === false
          ? () => onOpenPlaylist(parseExternalPlaylist(item.url).url, item.title)
          : undefined}
        onDismiss={dismissible ? () => setLinkItems((current) => current.filter((entry) => entry.url !== item.url)) : undefined}
      />
    )
  }

  const gridClass = 'grid grid-cols-1 gap-4 lg:[grid-template-columns:repeat(auto-fill,minmax(min(100%,340px),1fr))]'

  const tabBar = tabs.length > 0 && (
    <div className="mt-2">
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
  )

  return (
    <>
      {/* Las pestañas de búsqueda van en la barra superior, como en Spotify y Soulseek. */}
      {active && tabBar && (tabSlot ? createPortal(tabBar, tabSlot) : <div className="mb-3">{tabBar}</div>)}

      <section
        className={`float-card mb-4 rounded-xl p-4 ${isDragging ? 'outline outline-2 outline-offset-2 outline-accent' : ''}`}
        onDrop={canDownload ? handleDrop : undefined}
        onDragOver={canDownload ? (event) => handleDrag(event) : undefined}
        onDragEnter={canDownload ? (event) => handleDrag(event, true) : undefined}
        onDragLeave={canDownload ? (event) => handleDrag(event, false) : undefined}
      >
        <div className="mb-4 flex items-center gap-3">
          <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-line text-accent"><Icon size={18} /></span>
          <div>
            <h2 className="text-lg font-semibold text-fg">{config.title}</h2>
            <p className="text-sm text-muted">{config.description}</p>
          </div>
        </div>
        {/* Un solo campo: un enlace se descarga, cualquier otro texto se busca. */}
        <form onSubmit={handleSubmit} className="flex flex-col gap-3 sm:flex-row">
          <div className="relative w-full">
            <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-dim">
              {inputIsLink ? <Link2 size={16} /> : <Search size={16} />}
            </span>
            <input
              type="text"
              ref={searchInputRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={config.placeholder}
              className="w-full rounded-lg border border-line bg-bg py-3 pl-10 pr-3.5 text-sm text-fg placeholder-dim outline-none transition-colors focus:border-accent/70"
              style={inputIsLink ? { fontFamily: FONT_MONO } : undefined}
            />
          </div>
          <button
            type="submit"
            disabled={!query.trim() || (!inputIsLink && searching)}
            className="flex items-center justify-center gap-2 whitespace-nowrap rounded-lg bg-[#FFFFFF] px-6 py-3 text-sm font-medium text-surface transition-colors hover:bg-fg disabled:cursor-not-allowed disabled:opacity-50"
          >
            {loadsPlaylist ? <ListMusic size={15} /> : inputIsLink ? <Download size={15} /> : <Search size={15} />}
            {loadsPlaylist ? 'Cargar canciones' : inputIsLink ? 'Descargar AIFF' : searching ? 'Buscando…' : 'Buscar'}
          </button>
          {inputPlaylist?.single && (
            <button
              type="button"
              onClick={() => { onOpenPlaylist?.(inputPlaylist.url); setQuery('') }}
              className="flex items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-line px-5 py-3 text-sm font-medium text-fg transition-colors hover:bg-line"
            >
              <ListMusic size={15} /> Cargar playlist
            </button>
          )}
          {/* SoundCloud: la lista entera también se puede bajar de una vez. */}
          {loadsPlaylist && inputPlaylist.source === 'soundcloud' && (
            <button
              type="button"
              onClick={() => { downloadLink(query); setQuery('') }}
              className="flex items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-line px-5 py-3 text-sm font-medium text-fg transition-colors hover:bg-line"
            >
              <Download size={15} /> Descargar todo
            </button>
          )}
        </form>
        {message && (
          <div className="mt-3 flex items-start gap-2 text-sm">
            <p className="flex-1 text-muted">{message}</p>
            {showYtdlpUpdate && (
              <button
                type="button"
                onClick={updateYtdlp}
                disabled={updatingYtdlp}
                className="flex items-center gap-1.5 rounded-lg border border-line bg-bg px-3 py-1.5 text-xs font-medium text-fg transition-colors hover:border-accent/70 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <RefreshCw size={13} className={updatingYtdlp ? 'animate-spin' : ''} />
                {updatingYtdlp ? 'Actualizando...' : 'Actualizar yt-dlp'}
              </button>
            )}
          </div>
        )}
        {orphanJobs.length > 0 && (
          <ul className="mt-3 flex flex-col gap-2">
            {orphanJobs.map((job) => (
              <li key={job.id} className="rounded-lg border border-line bg-bg px-3 py-2.5">
                <p className="mb-2 flex items-center gap-2 truncate text-sm text-fg" title={job.title}>
                  <LoaderCircle size={14} className="shrink-0 animate-spin text-accent" /> {job.title}
                </p>
                <ProgressBar job={job} />
              </li>
            ))}
          </ul>
        )}
      </section>

      {linkItems.length > 0 && (
        <section className="mb-3 rounded-xl border border-line bg-surface p-4">
          <div className="mb-3 flex items-center justify-between gap-2">
            <p className="text-xs text-muted" style={{ fontFamily: FONT_MONO }}>desde enlace · {linkItems.length}</p>
            <button type="button" onClick={() => setLinkItems([])} className="btn-icon !px-2 !py-1 text-xs text-dim hover:text-fg">
              limpiar
            </button>
          </div>
          <ul className={gridClass}>{linkItems.map((item) => renderCard(item, { dismissible: true }))}</ul>
        </section>
      )}

      {(results.length > 0 || searchError) && (
        <section className="mb-3 rounded-xl border border-line bg-surface p-4">
          {searchError && <p className="text-sm text-muted">{searchError}</p>}
          {results.length > 0 && <ul className={gridClass}>{results.map((item) => renderCard(item))}</ul>}
        </section>
      )}

      {canDownload && (
        <PlaylistSelectModal
            open={Boolean(saveTarget)}
            playlists={destinationOptions}
            title="Guardar en…"
            subtitle="Mueve el archivo de temporales a esta carpeta"
            allowCreate
            onClose={() => setSaveTarget(null)}
            onSelect={(folder) => {
              const url = saveTarget
              setSaveTarget(null)
              if (url) saveTemp(url, folder || '')
            }}
          />
      )}
    </>
  )
}
