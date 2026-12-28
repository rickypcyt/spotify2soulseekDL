import AudioPlayer from './AudioPlayer'
import PreviewButton from './PreviewButton'
import { SpotifyLookupButton, SpotifyLookupPanel, useSpotifyLookups } from './SpotifyLookup'
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { CheckCircle2, ChevronDown, Copy, Download, FolderOpen, Gem, RefreshCw, Search, X, Zap } from 'lucide-react'
import { apiUrl, requestJson } from '../api/client'
import { toast } from 'react-toastify'
import { Checkbox, Chip } from './ui'
import PlaylistSelectModal from './PlaylistSelectModal'
import SearchActions from './SearchActions'
import FolderBrowserModal from './FolderBrowserModal'
import FormatBadge, { formatColor, formatTextColor } from './FormatBadge'
import { FONT_MONO, RESULTS_PER_TRACK, formatResultDuration, formatSize, formatSpeed } from '../constants'
import { extOf, kbpsOf, meetsMinBitrate, observedQueuesFrom, pickBest, pickBestQuality, pickFastTopQuality, pickFastest, rankResults, sourceAvailability } from '../utils/resultPicker'
import { fileStem, formatEta, previewHint, previewStatusLabel, qualityTier, remoteDirectoryOf, splitPath } from '../utils/resultFormat'

// Vista de página (búsqueda directa en Soulseek): cuántas filas se pintan de una vez.
const PAGE_CHUNK = 150
// En la tarjeta se ven los mejores; «Mostrar más» despliega el resto.
const CARD_VISIBLE = 4

const PAGE_SORTS = [
  { id: 'relevance', label: 'Relevancia' },
  { id: 'quality', label: 'Calidad' },
  { id: 'size', label: 'Tamaño' },
  { id: 'speed', label: 'Velocidad' },
  { id: 'user', label: 'Usuario' },
  { id: 'name', label: 'Nombre' },
]

const PAGE_COMPARATORS = {
  quality: (a, b) => (kbpsOf(b) || 0) - (kbpsOf(a) || 0) || (Number(b.size) || 0) - (Number(a.size) || 0),
  size: (a, b) => (Number(b.size) || 0) - (Number(a.size) || 0),
  speed: (a, b) => (Number(b.speed) || 0) - (Number(a.speed) || 0),
  user: (a, b) => String(a.username || '').localeCompare(String(b.username || ''), undefined, { sensitivity: 'base' }),
  name: (a, b) => splitPath(a.filename || '').base.localeCompare(splitPath(b.filename || '').base, undefined, { sensitivity: 'base', numeric: true }),
}

export default function SearchResults({
  search,
  limit = RESULTS_PER_TRACK,
  pickMode,
  formatPref,
  expanded,
  onToggleExpanded,
  collapsed,
  onToggleCollapsed,
  trackDownloaded,
  trackDownloads,
  trackSelected = false,
  pickedKeys,        // claves `usuario|archivo` marcadas; sin definir = el recomendado
  onTogglePick,      // (key, bestKey) => marca/desmarca un resultado para la descarga
  localPlaylists = [],
  formatFilters = [],
  minBitrate = 0,    // kbps; los resultados con pérdida por debajo no se muestran
  libraryNames,
  previews = {},
  onStartPreview,
  onSavePreview,
  quickSaveLabel,
  onQuickSavePreview,
  onDiscardPreview,
  onCancelPreview,
  storedFileStreamUrl,
  storedFileUrl,
  onCancelDownload,
  onRefreshSearch,
  onCancelSearch,
  variant = 'card',  // 'page': lista completa a todo el ancho, con filtros propios
}) {
  const s = search
  const page = variant === 'page'
  const rawResults = s.raw?.results
  // En la vista de página se ven todos los formatos: el filtro es el de la barra.
  const rankFilters = page ? null : formatFilters
  // Ordenar miles de resultados es caro: solo cuando cambian ellos o las preferencias.
  const allResults = useMemo(
    () => rankResults(rawResults || [], s.query, pickMode, formatPref, rankFilters, minBitrate),
    [rawResults, s.query, pickMode, formatPref, rankFilters, minBitrate],
  )
  const lowBitrateCount = useMemo(
    () => (minBitrate ? (rawResults || []).filter((res) => !meetsMinBitrate(res, minBitrate)).length : 0),
    [rawResults, minBitrate],
  )
  const lowBitrateNote = lowBitrateCount > 0
    ? `${lowBitrateCount} oculto${lowBitrateCount === 1 ? '' : 's'} por no llegar a ${minBitrate} kbps`
    : ''
  const [pageText, setPageText] = useState('')
  const [pageFormat, setPageFormat] = useState('all')
  const [pageSort, setPageSort] = useState('relevance')
  const [onlyFree, setOnlyFree] = useState(false)
  const [visibleCount, setVisibleCount] = useState(PAGE_CHUNK)
  const moreRef = useRef(null)
  const formatCounts = useMemo(() => {
    if (!page) return []
    const counts = new Map()
    allResults.forEach((res) => {
      const ext = extOf(res) || '?'
      counts.set(ext, (counts.get(ext) || 0) + 1)
    })
    return [...counts.entries()].sort((a, b) => b[1] - a[1])
  }, [page, allResults])
  const pageResults = useMemo(() => {
    if (!page) return allResults
    const words = pageText.toLowerCase().split(/\s+/).filter(Boolean)
    const filtered = allResults.filter((res) => {
      if (pageFormat !== 'all' && (extOf(res) || '?') !== pageFormat) return false
      if (onlyFree && res.freeSlot === false) return false
      if (!words.length) return true
      const haystack = `${res.filename || ''} ${res.username || ''}`.toLowerCase()
      return words.every((word) => haystack.includes(word))
    })
    const compare = PAGE_COMPARATORS[pageSort]
    return compare ? [...filtered].sort(compare) : filtered
  }, [page, allResults, pageText, pageFormat, pageSort, onlyFree])
  // Al cambiar filtros u orden se vuelve al primer bloque de filas.
  useEffect(() => {
    setVisibleCount(PAGE_CHUNK)
  }, [pageText, pageFormat, pageSort, onlyFree])
  // Más filas al acercarse al final de la lista.
  useEffect(() => {
    const target = moreRef.current
    if (!page || !target || typeof IntersectionObserver === 'undefined') return undefined
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) setVisibleCount((count) => count + PAGE_CHUNK)
    }, { rootMargin: '800px 0px' })
    observer.observe(target)
    return () => observer.disconnect()
  })
  const bestPick = useMemo(
    () => pickBest(allResults, pickMode, formatPref, rankFilters),
    [allResults, pickMode, formatPref, rankFilters],
  )
  // Estado online de los usuarios: solo de los primeros resultados, y la clave
  // solo cambia cuando cambia ese top (no en cada sondeo).
  const usernameKey = useMemo(() => [...new Set(
    allResults.slice(0, 40).map((result) => result.username).filter(Boolean)
  )].slice(0, 25).sort().join("\u001f"), [allResults])
  const [presences, setPresences] = useState({})
  // La fuente que se bajaría antes (hueco libre o cola corta, usuario activo, rápida).
  // Puesto real en la cola de cada usuario al que ya se le pidió algo (manda sobre su «libre»).
  const observedQueues = useMemo(() => observedQueuesFrom(previews), [previews])
  const fastestPick = useMemo(
    () => pickFastest(allResults, presences, formatPref, observedQueues),
    [allResults, presences, formatPref, observedQueues],
  )
  // La más rápida dentro del mejor nivel de calidad disponible.
  const fastTopPick = useMemo(
    () => pickFastTopQuality(allResults, presences, formatPref, rankFilters, observedQueues),
    [allResults, presences, formatPref, rankFilters, observedQueues],
  )
  // La de más calidad, independientemente del modo de orden elegido.
  const qualityPick = useMemo(
    () => pickBestQuality(allResults, presences, formatPref, rankFilters),
    [allResults, presences, formatPref, rankFilters],
  )
  const [openSavePlaylistMenu, setOpenSavePlaylistMenu] = useState(null)
  const audioRef = useRef(null)
  // Clic derecho en un resultado: { x, y, res }. «Ir a carpeta» abre folderTarget.
  const [contextMenu, setContextMenu] = useState(null)
  const [folderTarget, setFolderTarget] = useState(null)

  useEffect(() => {
    if (!contextMenu) return undefined
    const close = () => setContextMenu(null)
    const onKey = (event) => {
      if (event.key === 'Escape') close()
    }
    window.addEventListener('pointerdown', close)
    window.addEventListener('scroll', close, true)
    window.addEventListener('resize', close)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('pointerdown', close)
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('resize', close)
      window.removeEventListener('keydown', onKey)
    }
  }, [contextMenu])

  const openFolder = (res) => {
    const directory = remoteDirectoryOf(res.filename)
    if (!res.username || !directory) {
      toast.error('Este resultado no tiene carpeta')
      return
    }
    setContextMenu(null)
    setFolderTarget({ username: res.username, directory, filename: res.filename })
  }

  // Embed de Spotify por resultado (vista de página).
  const { lookups: spotifyLookups, toggle: toggleSpotify } = useSpotifyLookups()

  const copyPath = async (res) => {
    setContextMenu(null)
    try {
      await navigator.clipboard.writeText(res.filename)
      toast.success('Ruta copiada')
    } catch {
      toast.error('No se pudo copiar la ruta')
    }
  }

  useEffect(() => {
    const usernames = usernameKey ? usernameKey.split("\u001f") : []
    if (!usernames.length) return undefined
    let cancelled = false
    requestJson('/api/soulseek/users/status', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ usernames }),
    }).then((data) => {
      if (!cancelled) setPresences((previous) => ({ ...previous, ...(data.statuses || {}) }))
    }).catch(() => {})
    return () => {
      cancelled = true
    }
  }, [usernameKey])

  if (!s.raw) {
    return (
      <div className="px-1 py-2 text-sm text-muted" style={{ fontFamily: FONT_MONO }}>
        <p>esperando resultados&hellip;</p>
        <SearchActions searchId={s.searchId} onRefresh={onRefreshSearch} onCancel={onCancelSearch} />
      </div>
    )
  }
  const total = allResults.length
  const isInLibrary = (res) => Boolean(libraryNames?.size) && libraryNames.has(fileStem(res.filename))
  const inLibraryCount = libraryNames?.size ? allResults.filter(isInLibrary).length : 0

  if (s.raw.error || s.raw.status === 'error') {
    return (
      <div className="py-2">
        <Chip tone="coral">
          error · {typeof s.raw.error === 'string' ? s.raw.error : JSON.stringify(s.raw.error)}
        </Chip>
      </div>
    )
  }

  const normalizedStatus = String(s.raw.status || s.raw.state || s.status || '').toLowerCase()
  const terminalStatuses = new Set(['completed', 'complete', 'finished', 'failed', 'cancelled', 'canceled', 'error'])
  const activeStatuses = new Set(['active', 'searching', 'inprogress', 'in_progress', 'pending', 'running', 'queued', 'started', 'buscando'])
  const stillSearching =
    !s.raw?.isComplete &&
    !terminalStatuses.has(normalizedStatus) &&
    (activeStatuses.has(normalizedStatus) || !normalizedStatus && (s.pollCount || 0) < 10)

  if (!Array.isArray(allResults) || allResults.length === 0) {
    return stillSearching ? (
      <div className="py-2">
        <Chip tone="amber">
          buscando…{s.raw?.resultsCount ? ` ${s.raw.resultsCount} archivos encontrados` : ''}
        </Chip>
      </div>
    ) : (
      <p className="py-2 text-xs text-muted">
        sin resultados{lowBitrateNote && ` · ${lowBitrateNote}`}
      </p>
    )
  }

  // La recomendada, la de mejor calidad y la más rápida van arriba del todo, como filas normales
  // (en la vista de página, solo con el orden por relevancia y si pasan los filtros).
  const baseResults = page ? pageResults : allResults
  const pinned = page && pageSort !== 'relevance'
    ? []
    : [bestPick, fastTopPick, qualityPick, fastestPick].filter((res, index, list) => res && list.indexOf(res) === index && baseResults.includes(res))
  const ordered = pinned.length ? [...pinned, ...baseResults.filter((res) => !pinned.includes(res))] : baseResults
  // Tarjeta: los CARD_VISIBLE primeros, más los que tengan algo en marcha o marcado
  // (descarga, preview, casilla), para que no desaparezcan al plegar.
  const keepVisible = (res) => {
    const key = `${res.username}|${res.filename}`
    return Boolean(previews[key])
      || trackDownloads.some((download) => download.username === res.username && download.filename === res.filename)
      || Boolean(trackSelected && pickedKeys?.includes(key))
  }
  const cardResults = page || expanded
    ? ordered
    : ordered.filter((res, index) => index < CARD_VISIBLE || keepVisible(res))
  const cardHidden = ordered.length - cardResults.length
  const results = page ? ordered.slice(0, visibleCount) : cardResults
  // Si hay un preview transfiriéndose en este bloque no lo cerramos al
  // completarse la descarga: el reproductor no debe desaparecer mientras
  // se escucha. Un preview ya descargado no fuerza el bloque abierto.
  const hasActivePreview = results.some((res) => {
    const preview = previews[`${res.username}|${res.filename}`]
    return preview && ['encolando', 'descargando'].includes(preview.state)
  })
  const getDownloadForResult = (res) => trackDownloads.find((download) =>
    download.username === res.username && download.filename === res.filename
  )

  const rows = (
      <div className={page ? 'divide-y divide-line' : 'max-h-[300px] divide-y divide-line overflow-y-auto'}>
      {results.map((res, i) => {
        const resultDownload = getDownloadForResult(res)
        const activePreview = previews[`${res.username}|${res.filename}`]
        const isThisPreview = Boolean(activePreview)
        const progress = Math.min(100, Math.max(0, Number(resultDownload?.percent || 0)))
        const remainingBytes = Number(res.size) * (1 - progress / 100)
        const eta = resultDownload?.state === 'completado'
          ? null
          : formatEta(remainingBytes / Number(res.speed))
        const presence = presences[res.username] || 'desconocido'
        const presenceTitle = eta
          ? `Usuario ${presence} · descarga aproximada: ${eta}`
          : `Usuario ${presence}`
        const fullName = res.filename || res.file || res.name || res.path || `Resultado ${i + 1}`
        const { base, folder } = splitPath(fullName)
        const ext = extOf(res)
        const quality = qualityTier(res)
        const isBest = res === bestPick
        // «Rápida y top» ya dice las dos cosas: en su fila no se repiten las otras.
        const isFastTop = res === fastTopPick
        const isFastest = res === fastestPick && !isFastTop
        const isTopQuality = res === qualityPick && !isFastTop
        const availability = sourceAvailability(res, presences[res.username], observedQueues)
        const pickKey = `${res.username}|${res.filename}`
        const isPicked = trackSelected && (pickedKeys ? pickedKeys.includes(pickKey) : isBest)
        const inLibrary = isInLibrary(res)
        const duration = formatResultDuration(res)
        const isTransferring = isThisPreview && ['encolando', 'descargando'].includes(activePreview.state)
        const spotifyLookup = page ? spotifyLookups[pickKey] : null
        return (
        <div
          key={`${res.username || 'unknown'}|${res.filename || res.path || i}|${res.size || 0}`}
          onContextMenu={(event) => {
            event.preventDefault()
            setContextMenu({ x: event.clientX, y: event.clientY, res })
          }}
          className={`relative px-3 py-2.5 transition-colors ${inLibrary
            ? 'border-l-2 border-l-emerald-400 bg-emerald-400/[0.07]'
            : isBest
            ? 'border-l-2 border-l-accent bg-accent/[0.04]'
            : isFastTop
            ? 'border-l-2 border-l-amber-300/80 bg-amber-300/[0.05]'
            : isTopQuality
            ? 'border-l-2 border-l-violet-400/70 bg-violet-400/[0.04]'
            : isFastest
            ? 'border-l-2 border-l-emerald-400/70 bg-emerald-400/[0.04]'
            : isThisPreview
              ? 'bg-surface'
              : 'hover:bg-surface'}`}
        >
          <div className="flex items-start gap-2.5">
            {onTogglePick && (
              <span className="pt-0.5">
                <Checkbox
                  size={16}
                  checked={isPicked}
                  onChange={() => onTogglePick(pickKey, bestPick ? `${bestPick.username}|${bestPick.filename}` : null)}
                  title={isPicked ? 'Quitar de «descargar seleccionadas»' : 'Incluir en «descargar seleccionadas»'}
                />
              </span>
            )}
            <div
              className={`flex w-16 shrink-0 flex-col items-center gap-1 pt-0.5 leading-tight ${quality.text}`}
              style={{ fontFamily: FONT_MONO }}
              title={quality.label}
            >
              <FormatBadge ext={ext} size="lg" className="w-full" />
              <span className="block text-[10px] opacity-75">{quality.sub}</span>
            </div>

            <div className="min-w-0 flex-1">
              <div className="flex items-start gap-1.5">
                <p className="min-w-0 flex-1 break-words [overflow-wrap:anywhere] text-[13px] font-medium leading-snug text-fg" title={fullName}>
                  {base}
                </p>
                {inLibrary && (
                  <span
                    className="inline-flex shrink-0 items-center gap-1 rounded border border-emerald-400/40 bg-emerald-400/10 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wider text-emerald-300"
                    title="Ya tienes un archivo con este nombre en la biblioteca"
                  >
                    <CheckCircle2 size={11} /> En tu biblioteca
                  </span>
                )}
                {isBest && !inLibrary && (
                  <span className="shrink-0 pt-0.5 text-[10px] font-medium uppercase tracking-wider text-accent">
                    Recomendado
                  </span>
                )}
                {isFastTop && !inLibrary && (
                  <span
                    className="inline-flex shrink-0 items-center gap-0.5 pt-0.5 text-[10px] font-medium uppercase tracking-wider text-amber-200"
                    title="La más rápida entre las de mejor calidad disponible (sin pérdida si hay; si no, 320 kbps)"
                  >
                    <Zap size={10} fill="currentColor" strokeWidth={0} /><Gem size={10} /> Rápida y top
                  </span>
                )}
                {isTopQuality && !inLibrary && (
                  <span
                    className="inline-flex shrink-0 items-center gap-0.5 pt-0.5 text-[10px] font-medium uppercase tracking-wider text-violet-300"
                    title="La de más calidad entre los usuarios conectados"
                  >
                    <Gem size={10} /> Mejor calidad
                  </span>
                )}
                {isFastest && !inLibrary && (
                  <span
                    className="inline-flex shrink-0 items-center gap-0.5 pt-0.5 text-[10px] font-medium uppercase tracking-wider text-emerald-300"
                    title="La fuente que empezaría antes y bajaría más rápido"
                  >
                    <Zap size={10} fill="currentColor" strokeWidth={0} /> Más rápida
                  </span>
                )}
              </div>
              {folder && (
                <button
                  type="button"
                  onClick={() => openFolder(res)}
                  className="btn-icon mt-0.5 block w-full truncate !p-0 [direction:rtl] text-left text-[11px] text-dim transition-colors hover:text-fg hover:underline"
                  title={`Ir a carpeta: ${folder}`}
                >
                  {folder}
                </button>
              )}
              <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-muted tabular-nums" style={{ fontFamily: FONT_MONO }}>
                {res.username && (
                  <span className="inline-flex min-w-0 items-center gap-1.5" title={presenceTitle}>
                    <span
                      aria-label={presenceTitle}
                      className={`h-1.5 w-1.5 shrink-0 rounded-full ${presences[res.username] === 'Online'
                        ? 'bg-emerald-400'
                        : presences[res.username] === 'Away'
                          ? 'bg-amber-400'
                          : presences[res.username] === 'Offline'
                            ? 'bg-slate-500'
                            : 'bg-slate-600'
                      }`}
                    />
                    <span className="max-w-[140px] truncate">{res.username}</span>
                  </span>
                )}
                {availability && (
                  <span
                    title={availability.title}
                    className={`rounded px-1 py-px text-[10px] ${availability.tone === 'free'
                      ? 'bg-emerald-400/10 text-emerald-300'
                      : availability.tone === 'queue'
                        ? 'bg-amber-400/10 text-amber-300'
                        : 'bg-slate-500/15 text-dim'}`}
                  >
                    {availability.label}
                  </span>
                )}
                {res.size ? (
                  <span>{formatSize(res.size)}</span>
                ) : null}
                {res.speed ? (
                  <span>{formatSpeed(res.speed)}</span>
                ) : null}
                {duration && (
                  <span>{duration}</span>
                )}
                {eta && !isTransferring && (
                  <span
                    className="text-dim"
                    title={res.freeSlot === false ? 'Tiempo estimado de descarga, sin contar la espera en su cola' : 'Tiempo estimado de descarga'}
                  >
                    ~{eta}{res.freeSlot === false ? ' + cola' : ''}
                  </span>
                )}
              </div>
            </div>

            <div className="flex shrink-0 flex-col items-end gap-1">
              <PreviewButton
                preview={activePreview}
                onStart={() => onStartPreview(res)}
                onCancel={() => onCancelPreview(res)}
                isBest={isBest}
              />
              {page && (
                <SpotifyLookupButton lookup={spotifyLookup} onToggle={() => toggleSpotify(pickKey, res.filename)} />
              )}
            </div>
          </div>

          <SpotifyLookupPanel lookup={spotifyLookup} />

          {isTransferring && (
            <div className="mt-2">
              <p className="text-[10.5px] text-accent/90" style={{ fontFamily: FONT_MONO }}>
                {previewStatusLabel(activePreview)}
              </p>
              {previewHint(activePreview) && (
                <p className="mt-1 text-[10.5px] leading-snug text-muted">{previewHint(activePreview)}</p>
              )}
            </div>
          )}
          {isThisPreview && (
            <div className="mt-2">

              {activePreview.state === 'completado' && activePreview.path && (
                <>
                  <div className="mt-1 flex items-center gap-2">
                    <AudioPlayer
                      audioRef={audioRef}
                      size="sm"
                      src={activePreview.savedPath
                        ? storedFileStreamUrl('downloads', activePreview.savedPath)
                        : apiUrl(`/api/preview/stream?path=${encodeURIComponent(activePreview.path)}`)}
                      className="min-w-0 flex-1"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        audioRef.current?.pause()
                        audioRef.current?.load()
                      }}
                      title="Recargar preview"
                      aria-label="Recargar preview"
                      className="shrink-0 rounded border border-line px-1.5 py-1 text-muted transition-colors hover:border-[#FFFFFF]/40 hover:text-fg"
                    >
                      <RefreshCw size={11} />
                    </button>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {quickSaveLabel && !activePreview.savedPath && (
                      <button
                        onClick={() => {
                          audioRef.current?.pause()
                          audioRef.current?.removeAttribute('src')
                          audioRef.current?.load()
                          onQuickSavePreview(activePreview)
                        }}
                        title={`Guardar directo en la carpeta “${quickSaveLabel}”`}
                        className="max-w-56 truncate rounded border border-[#1DB954]/50 px-2 py-1 text-[11px] font-medium text-[#1DB954] transition-colors hover:bg-[#1DB954]/10"
                      >
                        Guardar en {quickSaveLabel}
                      </button>
                    )}
                    <button
                      onClick={() => {
                        if (!activePreview.savedPath) {
                          setOpenSavePlaylistMenu(activePreview.filename)
                        } else {
                          audioRef.current?.pause()
                          audioRef.current?.removeAttribute('src')
                          audioRef.current?.load()
                          onSavePreview(activePreview)
                        }
                      }}
                      disabled={Boolean(activePreview.savedPath)}
                      className="rounded border border-[#FFFFFF]/40 px-2 py-1 text-[11px] font-medium text-[#FFFFFF] transition-colors hover:bg-[#FFFFFF]/10 disabled:cursor-default disabled:opacity-60"
                    >
                      {activePreview.savedPath ? 'Guardado en biblioteca' : 'guardar en otra carpeta'}
                    </button>
                    <PlaylistSelectModal
                      open={openSavePlaylistMenu === activePreview.filename}
                      playlists={localPlaylists}
                      subtitle={activePreview.filename}
                      allowCreate
                      onClose={() => setOpenSavePlaylistMenu(null)}
                      onSelect={(playlist) => {
                        audioRef.current?.pause()
                        audioRef.current?.removeAttribute('src')
                        audioRef.current?.load()
                        setOpenSavePlaylistMenu(null)
                        if (playlist) onSavePreview(activePreview, playlist)
                        else onSavePreview(activePreview)
                      }}
                    />
                    {!activePreview.savedPath && (
                      <button
                        onClick={() => {
                          audioRef.current?.pause()
                          audioRef.current?.removeAttribute('src')
                          audioRef.current?.load()
                          onDiscardPreview(activePreview)
                        }}
                        className="rounded border border-muted/40 px-2 py-1 text-[11px] text-muted transition-colors hover:border-muted hover:text-fg"
                      >
                        descartar archivo
                      </button>
                    )}
                    <a
                      href={activePreview.savedPath
                        ? storedFileUrl('downloads', activePreview.savedPath)
                        : storedFileUrl('previews', activePreview.path)}
                      download={(activePreview.savedPath || activePreview.path).split(/[\\/]/).pop()}
                      title={`Guardar una copia en tu equipo: ${(activePreview.savedPath || activePreview.path).split(/[\\/]/).pop()}`}
                      className="inline-flex items-center gap-1.5 rounded border border-accent/50 bg-accent/10 px-2 py-1 text-[11px] font-medium text-accent transition-colors hover:border-accent hover:bg-accent/20 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
                    >
                      <Download size={12} strokeWidth={2.2} aria-hidden="true" />
                      Descargar archivo
                    </a>
                  </div>
                </>
              )}
              {activePreview.state === 'offline' && (
                <Chip tone="amber">usuario offline · inténtalo más tarde</Chip>
              )}
              {activePreview.state === 'no_disponible' && (
                <Chip tone="amber">usuario no disponible</Chip>
              )}
              {activePreview.state === 'error' && (
                <Chip tone="coral">error · {activePreview.error}</Chip>
              )}

            </div>
          )}
          {resultDownload && (
            <div className="mt-2">
              {resultDownload.state === 'encolando' && <Chip tone="queued">encolando</Chip>}
              {resultDownload.state === 'descargando' && (
                <Chip tone="active">descargando {Math.round(resultDownload.percent || 0)}%</Chip>
              )}
              {resultDownload.state === 'completado' && resultDownload.path && (
                <Chip tone="teal">guardado · {resultDownload.path}</Chip>
              )}
              {resultDownload.state === 'cancelado' && <Chip tone="neutral">cancelado</Chip>}
              {resultDownload.state === 'offline' && (
                <Chip tone="amber">usuario offline · inténtalo más tarde</Chip>
              )}
              {resultDownload.state === 'no_disponible' && (
                <Chip tone="amber">usuario no disponible</Chip>
              )}
              {resultDownload.state === 'error' && (
                <Chip tone="coral">error · {resultDownload.error}</Chip>
              )}
              {!['completado', 'error', 'cancelado', 'offline', 'no_disponible'].includes(resultDownload.state) && (
                <button
                  onClick={() => onCancelDownload(resultDownload.id)}
                  className="ml-2 rounded border border-[#FFFFFF]/40 px-2 py-1 text-[11px] text-[#FFFFFF] transition-colors hover:bg-[#FFFFFF]/10"
                >
                  Cancelar
                </button>
              )}
            </div>
          )}
        </div>
        )
      })}
      </div>
  )

  const overlays = (
    <>
      {contextMenu && createPortal(
        <div
          role="menu"
          aria-label="Opciones del resultado"
          className="fixed z-[400] w-80 overflow-hidden rounded-xl border border-line-strong bg-surface shadow-[0_18px_48px_rgba(0,0,0,0.6)]"
          style={{
            // Que no se salga de la pantalla por la derecha ni por abajo.
            left: Math.max(8, Math.min(contextMenu.x, window.innerWidth - 328)),
            top: Math.max(8, Math.min(contextMenu.y, window.innerHeight - 230)),
          }}
          onPointerDown={(event) => event.stopPropagation()}
          onContextMenu={(event) => event.preventDefault()}
        >
          <div className="border-b border-line bg-sunken px-4 py-3">
            <p className="truncate text-sm font-medium text-fg" title={contextMenu.res.filename}>
              {splitPath(contextMenu.res.filename || '').base}
            </p>
            <p className="mt-0.5 truncate text-xs text-muted" style={{ fontFamily: FONT_MONO }}>
              {contextMenu.res.username}
            </p>
          </div>
          <div className="p-1.5">
            {[
              {
                icon: FolderOpen,
                iconClass: 'text-accent',
                label: 'Ir a carpeta',
                hint: 'Ver el resto de archivos de esa carpeta',
                onClick: () => openFolder(contextMenu.res),
              },
              {
                icon: Copy,
                iconClass: 'text-muted',
                label: 'Copiar ruta',
                hint: 'Ruta completa del archivo en Soulseek',
                onClick: () => copyPath(contextMenu.res),
              },
            ].map(({ icon: Icon, iconClass, label, hint, onClick }) => (
              <button
                key={label}
                type="button"
                role="menuitem"
                onClick={onClick}
                className="btn-icon flex w-full items-center gap-3.5 !rounded-lg !px-3 !py-2.5 text-left transition-colors hover:bg-surface-2 focus-visible:bg-surface-2"
              >
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-line">
                  <Icon size={18} className={iconClass} />
                </span>
                <span className="min-w-0">
                  <span className="block text-[15px] font-medium text-fg">{label}</span>
                  <span className="block truncate text-xs text-muted">{hint}</span>
                </span>
              </button>
            ))}
          </div>
        </div>,
        document.body,
      )}
      <FolderBrowserModal
        key={folderTarget ? `${folderTarget.username}|${folderTarget.directory}` : 'closed'}
        target={folderTarget}
        onClose={() => setFolderTarget(null)}
        previews={previews}
        onStartPreview={(file, isOrigin) => onStartPreview(file, '', { asTrack: isOrigin })}
        onCancelPreview={onCancelPreview}
        onSavePreview={onSavePreview}
        quickSaveLabel={quickSaveLabel}
        onQuickSavePreview={onQuickSavePreview}
        onDiscardPreview={onDiscardPreview}
        storedFileStreamUrl={storedFileStreamUrl}
        libraryNames={libraryNames}
      />
    </>
  )

  if (page) {
    const hiddenCount = baseResults.length - results.length
    const chipClass = (on) => `rounded-full border px-2.5 py-1 text-[11px] transition-colors ${on
      ? 'border-accent/60 bg-accent/15 text-accent'
      : 'border-line text-muted hover:border-line-strong hover:text-fg'}`
    return (
      <div className="rounded-lg border border-line bg-sunken">
        <div className="sticky z-10 space-y-2.5 rounded-t-lg border-b border-line bg-sunken/95 px-3 py-3 backdrop-blur" style={{ top: 'var(--topbar-h, 0px)' }}>
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex min-w-[12rem] flex-1 items-center gap-2 rounded-lg border border-line bg-surface px-2.5 py-1.5 focus-within:border-accent/70">
              <Search size={14} className="shrink-0 text-dim" />
              <input
                type="text"
                value={pageText}
                onChange={(event) => setPageText(event.target.value)}
                placeholder="Filtrar por archivo, carpeta o usuario"
                className="min-w-0 flex-1 bg-transparent text-sm text-fg placeholder-dim outline-none"
              />
              {pageText && (
                <button type="button" onClick={() => setPageText('')} className="text-dim hover:text-fg" aria-label="Borrar filtro">
                  <X size={14} />
                </button>
              )}
            </label>
            <select
              value={pageSort}
              onChange={(event) => setPageSort(event.target.value)}
              className="rounded-lg border border-line bg-surface px-2.5 py-1.5 text-sm text-fg outline-none focus:border-accent/70"
              aria-label="Ordenar resultados"
            >
              {PAGE_SORTS.map((sort) => <option key={sort.id} value={sort.id}>Orden: {sort.label}</option>)}
            </select>
            <button type="button" onClick={() => setOnlyFree((value) => !value)} className={chipClass(onlyFree)} title="Ocultar usuarios sin hueco libre (con cola)">
              <Zap size={11} className="mr-1 inline" />Sin cola
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-1.5" style={{ fontFamily: FONT_MONO }}>
            <button
              type="button"
              onClick={() => setPageFormat('all')}
              aria-pressed={pageFormat === 'all'}
              className={`inline-flex h-7 items-center gap-1.5 rounded-full border pl-3 pr-1 text-[11px] font-semibold tracking-wide transition-all ${pageFormat === 'all'
                ? 'border-transparent bg-accent text-sunken shadow-sm'
                : 'border-line bg-surface text-muted hover:border-line-strong hover:text-fg'}`}
            >
              TODOS
              <span className={`rounded-full px-1.5 py-0.5 text-[10px] leading-none tabular-nums ${pageFormat === 'all' ? 'bg-black/20' : 'bg-sunken text-dim'}`}>{total}</span>
            </button>
            {formatCounts.map(([ext, count]) => {
              const on = pageFormat === ext
              return (
                <button
                  key={ext}
                  type="button"
                  onClick={() => setPageFormat(on ? 'all' : ext)}
                  aria-pressed={on}
                  className={`inline-flex h-7 items-center gap-1.5 rounded-full border pl-2.5 pr-1 text-[11px] font-bold tracking-wide transition-all ${on
                    ? `border-transparent ${formatColor(ext)} text-[#0b0b0f] shadow-sm`
                    : `border-line bg-surface ${formatTextColor(ext)}`}`}
                >
                  {!on && <span className={`h-1.5 w-1.5 rounded-full ${formatColor(ext)}`} aria-hidden="true" />}
                  {String(ext).toUpperCase()}
                  <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold leading-none tabular-nums ${on ? 'bg-black/20' : 'bg-sunken text-dim'}`}>{count}</span>
                </button>
              )
            })}
            <span className="ml-auto text-[11px] text-muted">
              {stillSearching && <span className="mr-2 text-amber-300">buscando…</span>}
              {baseResults.length === total ? `${total} resultados` : `${baseResults.length} de ${total}`}
              {inLibraryCount > 0 && <span className="ml-2 text-emerald-400">· {inLibraryCount} en tu biblioteca</span>}
              {lowBitrateNote && <span className="ml-2 text-dim">· {lowBitrateNote}</span>}
            </span>
          </div>
        </div>
        {baseResults.length === 0 ? (
          <p className="px-3 py-6 text-center text-sm text-muted">Ningún resultado coincide con los filtros.</p>
        ) : rows}
        {hiddenCount > 0 && (
          <div ref={moreRef} className="border-t border-line p-2 text-center">
            <button
              type="button"
              onClick={() => setVisibleCount((count) => count + PAGE_CHUNK)}
              className="rounded border border-line px-3 py-1.5 text-xs text-muted transition-colors hover:border-line-strong hover:text-fg"
            >
              Mostrar más · quedan {hiddenCount}
            </button>
          </div>
        )}
        {overlays}
      </div>
    )
  }

  return (
    <details
      key={s.searchId}
      open={!collapsed && (!trackDownloaded || hasActivePreview)}
      onToggle={(event) => {
        const isOpen = event.currentTarget.open
        onToggleCollapsed(s.searchId, isOpen)
      }}
      className="group rounded-md border border-line bg-sunken"
    >
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-2.5 py-2 text-[11px] text-muted [&::-webkit-details-marker]:hidden">
        <span style={{ fontFamily: FONT_MONO }}>
          {total} {total === 1 ? 'resultado' : 'resultados'} en Soulseek
          {inLibraryCount > 0 && (
            <span className="ml-2 text-emerald-400">· {inLibraryCount} ya en tu biblioteca</span>
          )}
          {lowBitrateNote && <span className="ml-2 text-dim">· {lowBitrateNote}</span>}
        </span>
        <ChevronDown size={14} className="shrink-0 transition-transform duration-150 group-open:rotate-180" />
      </summary>
      <div className="border-t border-line">
        {rows}
        {(cardHidden > 0 || (expanded && ordered.length > CARD_VISIBLE)) && (
          <button
            type="button"
            onClick={() => onToggleExpanded?.(s.searchId)}
            className="w-full border-t border-line px-3 py-1.5 text-center text-[11px] text-muted transition-colors hover:bg-surface hover:text-fg"
          >
            {expanded ? 'Mostrar menos' : `Mostrar ${cardHidden} más`}
          </button>
        )}
      </div>
      {overlays}
    </details>
  )
}
