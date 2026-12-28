import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'react-toastify'
import { request, requestJson } from '../api/client'
import { Folder, FolderPlus } from 'lucide-react'
import DownloadReview from './DownloadReview'
import PlaylistSelectModal from './PlaylistSelectModal'
import TrackList from './TrackList'
import { isLibraryFile } from '../constants'
import { pickBest, rankResults } from '../utils/resultPicker'
import { fileStem } from '../utils/resultFormat'
import { getSpotifyTrackId, matchesLibraryFile, trackIdentity } from '../utils/spotify'
import { fetchSpotifyLinkName, loadPlaylistSnapshot, loadSearchCache, savePlaylistSnapshot } from '../utils/storage'
import { isImportUrl } from '../utils/listImport'
import { SOURCE_LABELS } from '../utils/externalPlaylist'
import { externalJobs, isExternalJobActive, useExternalJobs } from '../utils/externalJobs'
import { useDownloads } from '../hooks/useDownloads'
import { usePreview } from '../hooks/usePreview'
import { useSearches } from '../hooks/useSearches'

const TERMINAL_SEARCH_STATUSES = ['completed', 'complete', 'finished', 'failed', 'error', 'cancelled', 'canceled']
// Fuentes a probar por canción en la descarga masiva (la mejor + alternativas).
const MAX_SOURCES_PER_TRACK = 3
const ACTIVE_DOWNLOAD_STATES = new Set(['encolando', 'descargando', 'reintentando'])
const resultKey = (res) => `${res.username}|${res.filename}`

// Una sesión = una pestaña de playlist. Se mantiene montada aunque no sea la
// pestaña activa para que búsquedas/descargas sigan en segundo plano.
export default function PlaylistSession({
  session,           // { key, url, provider, name }
  active,
  refreshTick,       // al cambiar, recarga la playlist desde el origen
  initialSnapshot,   // snapshot precargado (opcional)
  onMeta,            // (key, meta) => reporta nombre/stats para la barra de tabs
  onRegister,        // (key, handlers) => registra quickSave para SourceInput
  onHistoryAdd,      // ({url, name}) => añade al historial
  config,
  diagnostics,
  libraryIndex,
  fetchDiagnostics,
  localPlaylists,
  folderOverrides,
  rememberFolderOverride,
  pickMode,
  formatPref,
  formatFilters,
  minBitrate,
  saveTemporaryPreviewToLibrary,
  embedCoverInFile,
  storedFileUrl,
  storedFileStreamUrl,
  onSearchSoulseek,  // (texto) => abre esa búsqueda en la sección Soulseek
  onSearchExternal,  // ('youtube' | 'soundcloud' | 'bandcamp', texto) => abre esa búsqueda en esa sección
  onRevealFile,      // (ruta) => abre la carpeta del archivo en el explorador
}) {
  const [tracks, setTracks] = useState([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [selected, setSelected] = useState(new Set())
  // Resultados marcados por pista: índice -> claves `usuario|archivo`. Si una pista
  // seleccionada no tiene entrada, cuenta el resultado recomendado.
  const [picks, setPicks] = useState({})
  const [manualDownloadedTracks, setManualDownloadedTracks] = useState(() => new Set())
  // Pistas guardadas en la biblioteca desde una preview en esta sesión: pasan a
  // «Descargadas» al momento, sin esperar al siguiente sondeo del índice.
  const [savedTrackKeys, setSavedTrackKeys] = useState(() => new Set())
  const markSavedToLibrary = useCallback((trackKey) => {
    setSavedTrackKeys((current) => (current.has(trackKey) ? current : new Set(current).add(trackKey)))
  }, [])
  const [ignoredTracks, setIgnoredTracks] = useState(() => new Set())
  const [outputFolderName, setOutputFolderName] = useState('')
  const [currentPlaylistName, setCurrentPlaylistName] = useState(session.name || '')
  const [initialSearches, setInitialSearches] = useState([])
  const [missingFolder, setMissingFolder] = useState(null)   // { save, folder, playlistName }
  const [relocateFolder, setRelocateFolder] = useState(null) // { save, playlistName }
  // Revisión de descargas: ids de tareas ya decididas y las aplazadas ("después").
  const [reviewedTasks, setReviewedTasks] = useState(() => new Set())
  const [deferredTasks, setDeferredTasks] = useState(() => [])
  const snapshotPromiseRef = useRef(null)
  const prevRefreshTickRef = useRef(refreshTick)

  const {
    searches, setSearches, searchTrack, autoSearchAll, refreshSearch, cancelSearch,
    getTrackSearch, expandedSearches, collapsedSearches,
    toggleExpandedSearch, toggleCollapsedSearch, collapseTrackResults, resetSearches,
  } = useSearches({
    tracks,
    url: session.url,
    initialSearches,
  })

  const {
    previews, startPreview, cancelPreview, savePreviewToLibrary, discardActivePreview,
  } = usePreview({ tracks, outputFolderName, playlistKey: session.url, fetchDiagnostics, onSavedToLibrary: markSavedToLibrary })

  // No colapsar los resultados de un track con preview activo: el reproductor
  // desaparecería/cortaría el audio al terminar la descarga.
  const hasTrackPreview = useCallback((i) => {
    const results = getTrackSearch(i)?.raw?.results || []
    return results.some((res) => {
      const preview = previews[`${res.username}|${res.filename}`]
      return preview && preview.state !== 'error'
    })
  }, [getTrackSearch, previews])

  const collapseResultsIfNoPreview = useCallback((i) => {
    if (!hasTrackPreview(i)) collapseTrackResults(i)
  }, [hasTrackPreview, collapseTrackResults])

  const { downloads, enqueueBulk, cancelTrackDownload, getTrackDownloads, resetDownloads, updateDownloadTask } = useDownloads({
    tracks,
    outputFolderName,
    playlistKey: session.url,
    maxConcurrent: config.download_concurrency,
    fetchDiagnostics,
    collapseTrackResults: collapseResultsIfNoPreview,
  })

  // ---- carga de la playlist desde el origen (Spotify / texto) ----
  const fetchPlaylist = useCallback(async () => {
    if (loading) return
    if (isImportUrl(session.url)) {
      setError('No se encontraron las canciones de esta lista importada. Cierra la pestaña y vuelve a importarla.')
      return
    }
    resetSearches()
    resetDownloads()
    setLoading(true)
    setError('')
    setTracks([])
    try {
      const r = await request('/api/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: session.url, provider: session.provider }),
      })
      const data = await r.json()
      if (!r.ok) throw new Error(data.error || 'Error')
      const loaded = data.tracks || []
      // Si el backend no trajo nombre (p. ej. el archivo de nombre quedó vacío),
      // se resuelve contra la API de Spotify para que la pestaña muestre el título.
      let playlistName = data.playlist_name || ''
      if (!playlistName && session.provider !== 'soulseek') {
        playlistName = await fetchSpotifyLinkName(session.url)
      }
      setCurrentPlaylistName(playlistName)
      const cachedSearches = await loadSearchCache(session.url, loaded)
      setSearches(cachedSearches)
      setTracks(loaded)
      setSelected(new Set())
      setPicks({})
      if (data.source === 'soulseek') {
        // En "Soulseek directo" el texto ya es la query: lanzar la búsqueda
        // al cargar la card para no tener que pulsar "buscar" otra vez.
        loaded.forEach((track, i) => {
          const q = (track.search_query || '').trim()
          if (q) searchTrack(i, q)
        })
      } else {
        onHistoryAdd?.({ url: session.url, name: playlistName || session.url })
      }
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }, [loading, session.url, session.provider, resetSearches, resetDownloads, setSearches, onHistoryAdd, searchTrack])

  // ---- bootstrap: restaurar snapshot o cargar desde el origen ----
  // StrictMode ejecuta el efecto dos veces: la promesa del snapshot se guarda
  // en ref para no repetir el fetch, y el primer .then queda cancelado.
  useEffect(() => {
    let cancelled = false
    if (!snapshotPromiseRef.current) {
      snapshotPromiseRef.current = initialSnapshot && Object.keys(initialSnapshot).length > 0
        ? Promise.resolve(initialSnapshot)
        : loadPlaylistSnapshot(session.key)
    }
    snapshotPromiseRef.current.then(async (snapshot) => {
      if (cancelled) return
      const snapshotTracks = Array.isArray(snapshot?.tracks) ? snapshot.tracks : []
      if (snapshotTracks.length > 0) {
        // La caché de búsquedas entra a la vez que las canciones: así la búsqueda
        // automática ya sabe cuáles están buscadas y no las repite.
        const cached = await loadSearchCache(session.url, snapshotTracks)
        if (cancelled) return
        setSearches(cached)
        setInitialSearches(cached)
        setTracks(snapshotTracks)
        setSelected(new Set())
        setPicks({})
        setOutputFolderName(snapshot.outputFolderName || '')
        const snapshotName = snapshot.playlist_name || session.name || ''
        setCurrentPlaylistName(snapshotName)
        if (!snapshotName && session.provider !== 'soulseek') {
          fetchSpotifyLinkName(session.url).then((name) => {
            if (name) setCurrentPlaylistName(name)
          })
        }
      } else {
        fetchPlaylist()
      }
    })
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // ---- refresh manual desde la barra de tabs ----
  useEffect(() => {
    if (prevRefreshTickRef.current === refreshTick) return
    prevRefreshTickRef.current = refreshTick
    fetchPlaylist()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshTick])

  // ---- persistir snapshot de la pestaña ----
  useEffect(() => {
    if (tracks.length === 0) return
    savePlaylistSnapshot(session.key, {
      url: session.url,
      provider: session.provider,
      tracks,
      playlist_name: currentPlaylistName,
      outputFolderName,
    })
  }, [session.key, session.url, session.provider, tracks, currentPlaylistName, outputFolderName])

  // ---- estado descargada/ignorada por track ----
  useEffect(() => {
    if (!session.url) return undefined
    let cancelled = false
    requestJson(`/api/playlist/status?playlist_key=${encodeURIComponent(session.url)}`)
      .then((data) => {
        if (cancelled) return
        const statuses = data.statuses || {}
        setManualDownloadedTracks(new Set(
          Object.entries(statuses).filter(([, info]) => info && info.downloaded).map(([trackKey]) => trackKey)
        ))
        setIgnoredTracks(new Set(
          Object.entries(statuses).filter(([, info]) => info && info.ignored).map(([trackKey]) => trackKey)
        ))
      })
      .catch(() => {})
    return () => { cancelled = true }
  }, [session.url])

  // ---- guardado rápido: carpeta destino de esta playlist ----
  // En una ruta «/» separa carpetas; en el nombre de una playlist, no.
  const ownFolderName = (currentPlaylistName || '').replace(/[\\/]/g, '_')
  const quickSaveFolder = currentPlaylistName
    ? (folderOverrides[currentPlaylistName] || folderOverrides[ownFolderName] || ownFolderName)
    : ''
  // Si ya hay en la biblioteca una playlist con ese nombre (sin distinguir
  // mayúsculas), las descargas van ahí en vez de crear una carpeta nueva.
  const existingPlaylistFolder = quickSaveFolder
    ? localPlaylists.find((name) => name.toLowerCase() === quickSaveFolder.toLowerCase()) || ''
    : ''
  const downloadFolder = outputFolderName.trim() || existingPlaylistFolder || quickSaveFolder

  const quickSavePreview = (preview) => {
    if (!quickSaveFolder) return
    const existing = localPlaylists.find(
      (name) => name.toLowerCase() === quickSaveFolder.toLowerCase()
    )
    if (existing) {
      savePreviewToLibrary(preview, existing)
    } else {
      setMissingFolder({
        save: (folder) => savePreviewToLibrary(preview, folder),
        folder: quickSaveFolder,
        playlistName: currentPlaylistName,
      })
    }
  }

  const quickSaveTempFile = useCallback((path) => {
    if (!quickSaveFolder) return false
    const existing = localPlaylists.find(
      (name) => name.toLowerCase() === quickSaveFolder.toLowerCase()
    )
    if (existing) return saveTemporaryPreviewToLibrary(path, existing)
    setMissingFolder({
      save: (folder) => saveTemporaryPreviewToLibrary(path, folder),
      folder: quickSaveFolder,
      playlistName: currentPlaylistName,
    })
    return true
  }, [quickSaveFolder, localPlaylists, saveTemporaryPreviewToLibrary, currentPlaylistName])

  const saveSpotifyPreviewToLibrary = useCallback(async (preview, folderName) => {
    try {
      const data = await requestJson('/api/spotify/preview/download', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          preview_url: preview.previewUrl,
          track_name: preview.trackName,
          artists: preview.artists,
        }),
      })
      await saveTemporaryPreviewToLibrary(data.path, folderName || quickSaveFolder)
    } catch (error) {
      toast.error(`No se pudo guardar el preview de Spotify: ${error.message}`)
    }
  }, [saveTemporaryPreviewToLibrary, quickSaveFolder])

  const embedDownloadCover = useCallback((download, track) => {
    return embedCoverInFile(download.path, track.cover_url)
  }, [embedCoverInFile])

  // ---- reportar meta a la barra de tabs / navbar ----
  const downloadEntries = Object.values(downloads).flatMap((value) => Array.isArray(value) ? value : value ? [value] : [])
  const queuedDownloadCount = downloadEntries.filter((d) => d.state === 'encolando').length
  const activeDownloadCount = downloadEntries.filter((d) => d.state === 'descargando').length
  const activeSearchCount = searches.filter(
    (s) => s.searchId && !s.raw?.isComplete && !TERMINAL_SEARCH_STATUSES.includes(String(s.status || '').toLowerCase())
  ).length
  const displayName = session.provider === 'soulseek' ? session.url : (currentPlaylistName || session.name || '')

  useEffect(() => {
    onMeta?.(session.key, {
      name: displayName,
      loading,
      trackCount: tracks.length,
      queued: queuedDownloadCount,
      active: activeDownloadCount,
      searches: activeSearchCount,
      quickSaveFolder,
    })
  }, [session.key, onMeta, displayName, loading, tracks.length, queuedDownloadCount, activeDownloadCount, activeSearchCount, quickSaveFolder])

  // Registrar el quick-save de temporales para que SourceInput y la playlist de Temporales
  // puedan delegar en la carpeta de esta playlist cuando es la tab activa.
  useEffect(() => {
    onRegister?.(session.key, { quickSaveTempFile, quickSaveFolder })
  }, [session.key, onRegister, quickSaveTempFile, quickSaveFolder])

  // ---- interacciones de tracks ----
  const copy = (q) =>
    navigator.clipboard.writeText(q).then(() => toast.success('Copiado: ' + q)).catch(() => toast.error('No se pudo copiar'))

  const updateQuery = (i, newQuery) => {
    setTracks((prev) => prev.map((track, index) => index === i ? { ...track, search_query: newQuery } : track))
  }

  const clearPicks = (i) =>
    setPicks((prev) => {
      if (!(i in prev)) return prev
      const next = { ...prev }
      delete next[i]
      return next
    })

  const toggleSelect = (i) => {
    // Al volver a seleccionarla se parte otra vez del recomendado.
    clearPicks(i)
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(i)) next.delete(i)
      else next.add(i)
      return next
    })
  }

  const selectAll = (checked) => {
    setPicks({})
    setSelected(checked ? new Set(tracks.map((_, i) => i)) : new Set())
  }

  // Buscar una pista la selecciona (con el recomendado de los nuevos resultados).
  const searchAndSelect = (i, query) => {
    clearPicks(i)
    setSelected((prev) => (prev.has(i) ? prev : new Set(prev).add(i)))
    searchTrack(i, query)
  }

  // Marcar/desmarcar un resultado concreto. bestKey: el recomendado, que cuenta como
  // marcado mientras la pista esté seleccionada y no se haya tocado ninguno.
  const togglePick = (i, key, bestKey) => {
    const current = picks[i] ?? (selected.has(i) && bestKey ? [bestKey] : [])
    const next = current.includes(key) ? current.filter((k) => k !== key) : [...current, key]
    if (next.length === 0) clearPicks(i)
    else setPicks((prev) => ({ ...prev, [i]: next }))
    setSelected((prev) => {
      const set = new Set(prev)
      if (next.length) set.add(i)
      else set.delete(i)
      return set
    })
  }

  const isTrackDone = (track) => {
    const key = trackIdentity(track)
    return manualDownloadedTracks.has(key) || ignoredTracks.has(key) || isTrackDownloaded(track)
  }


  // Descarga masiva: todas a la vez (la cola respeta el límite de simultáneas),
  // con alternativas por si una fuente no responde, y a la carpeta de la playlist.
  const downloadSelected = () => {
    if (!downloadFolder) {
      toast.error('Esta playlist no tiene nombre de carpeta: elige una antes de descargar')
      return
    }
    const items = []
    let skipped = 0
    let noResults = 0
    tracks.forEach((track, i) => {
      if (!selected.has(i)) return
      if (isTrackDone(track)) {
        skipped += 1
        return
      }
      const s = getTrackSearch(i)
      const ranked = rankResults(s?.raw?.results || [], s?.query, pickMode, formatPref, formatFilters, minBitrate)
      const best = pickBest(ranked, pickMode, formatPref, formatFilters)
      const chosenKeys = picks[i]
      // Lo marcado a mano vale aunque su formato quede fuera de los filtros
      // (la vista de búsqueda directa muestra todos los formatos).
      const chosen = chosenKeys
        ? (s?.raw?.results || []).filter((res, n, all) => chosenKeys.includes(resultKey(res))
          && all.findIndex((other) => resultKey(other) === resultKey(res)) === n)
        : best ? [best] : []
      if (chosen.length === 0) {
        noResults += 1
        return
      }
      const tasks = getTrackDownloads(i)
      chosen.forEach((result) => {
        // El mismo archivo ya en cola, bajando o bajado: no repetirlo.
        const busy = tasks.some((task) => task.username === result.username && task.filename === result.filename
          && (ACTIVE_DOWNLOAD_STATES.has(task.state) || task.state === 'completado'))
        if (busy) {
          skipped += 1
          return
        }
        // Con el recomendado por defecto se añaden alternativas de otros usuarios
        // (si uno no responde, otro sí). Lo marcado a mano se baja tal cual.
        const alternates = []
        if (!chosenKeys) {
          const users = new Set([result.username])
          for (const res of ranked) {
            if (alternates.length >= MAX_SOURCES_PER_TRACK - 1) break
            if (res === result || users.has(res.username)) continue
            users.add(res.username)
            alternates.push(res)
          }
        }
        items.push({ index: i, result, alternates })
      })
    })
    const notes = [
      skipped ? `${skipped} ya descargada(s)` : '',
      noResults ? minBitrate
        ? `${noResults} sin resultados de ${minBitrate} kbps o más (o sin buscar)`
        : `${noResults} sin resultados (búscalas primero)` : '',
    ].filter(Boolean).join(' · ')
    if (items.length === 0) {
      toast.info(notes ? `Nada que descargar: ${notes}` : 'Nada que descargar')
      return
    }
    enqueueBulk(items, downloadFolder)
    if (notes) toast.info(`Se saltan ${notes}`)
  }

  // ---- descarga directa con yt-dlp (playlists de YouTube y SoundCloud) ----
  const allExternalJobs = useExternalJobs()
  // Último trabajo de cada canción de esta playlist, por enlace.
  const jobByUrl = useMemo(
    () => new Map(allExternalJobs.filter((job) => job.track?.playlist_key === session.url).map((job) => [job.url, job])),
    [allExternalJobs, session.url],
  )
  useEffect(() => externalJobs.onFinished((job) => {
    if (job.status === 'done' && job.track?.playlist_key === session.url) markSavedToLibrary(job.track.track_key)
  }), [session.url, markSavedToLibrary])
  // Origen común de la lista, para el botón de descarga directa en bloque.
  const directSource = SOURCE_LABELS[tracks.find((track) => track.source_url)?.source] || ''

  const downloadDirect = async (indexes) => {
    if (!downloadFolder) {
      toast.error('Esta playlist no tiene nombre de carpeta: elige una antes de descargar')
      return
    }
    for (const i of indexes) {
      const track = tracks[i]
      const job = jobByUrl.get(track?.source_url)
      if (!track?.source_url || (job && isExternalJobActive(job))) continue
      try {
        await externalJobs.start(track.source, track.source_url, {
          folder: downloadFolder,
          title: [track.artists, track.track_name].filter(Boolean).join(' - '),
          track: {
            track_key: trackIdentity(track),
            track_name: track.track_name,
            artists: track.artists,
            playlist_key: session.url,
          },
        })
      } catch (err) {
        toast.error(`No se pudo iniciar la descarga: ${err.message}`)
        return
      }
    }
  }

  const downloadSelectedDirect = () => {
    const indexes = [...selected].sort((a, b) => a - b).filter((i) => tracks[i] && !isTrackDone(tracks[i]))
    if (indexes.length === 0) toast.info('Nada que descargar: las seleccionadas ya están descargadas o ignoradas')
    else downloadDirect(indexes)
  }

  // ---- revisión de descargas ----
  const reviewQueue = (() => {
    const pending = []
    Object.entries(downloads).forEach(([index, value]) => {
      const tasks = Array.isArray(value) ? value : value ? [value] : []
      tasks.forEach((task) => {
        if (task.state === 'completado' && task.path && !reviewedTasks.has(task.id)) {
          pending.push({ task, index: Number(index), track: tracks[Number(index)] })
        }
      })
    })
    const deferred = new Set(deferredTasks)
    return [...pending.filter((item) => !deferred.has(item.task.id)), ...pending.filter((item) => deferred.has(item.task.id))]
  })()
  const reviewItem = reviewQueue[0]

  const markReviewed = (taskId) => {
    setReviewedTasks((current) => new Set(current).add(taskId))
    setDeferredTasks((current) => current.filter((id) => id !== taskId))
  }

  const keepReviewed = () => {
    if (reviewItem) markReviewed(reviewItem.task.id)
  }

  const deferReviewed = () => {
    if (!reviewItem || reviewQueue.length < 2) return
    setDeferredTasks((current) => [...current.filter((id) => id !== reviewItem.task.id), reviewItem.task.id])
  }

  const deleteReviewed = async () => {
    if (!reviewItem) return
    const { task, index, track } = reviewItem
    markReviewed(task.id)
    // Optimista: se marca eliminada al instante; si el servidor falla se restaura.
    const key = trackIdentity(track)
    const hadManual = manualDownloadedTracks.has(key)
    updateDownloadTask(index, task.id, { state: 'eliminado', path: null })
    setManualDownloadedTracks((current) => {
      const next = new Set(current)
      next.delete(key)
      return next
    })
    try {
      await requestJson('/api/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: task.path, dir: 'downloads' }),
      })
      await requestJson('/api/playlist/status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ playlist_key: session.url, track_key: key, downloaded: false }),
      }).catch(() => {})
      fetchDiagnostics()
      toast.info(`Eliminada: ${track?.track_name || task.filename}. Queda pendiente para probar otra versión.`)
    } catch (err) {
      updateDownloadTask(index, task.id, { state: task.state, path: task.path })
      if (hadManual) setManualDownloadedTracks((current) => new Set(current).add(key))
      setReviewedTasks((current) => {
        const next = new Set(current)
        next.delete(task.id)
        return next
      })
      toast.error('No se pudo eliminar: ' + err.message)
    }
  }

  // Nombres (sin extensión) de los archivos de la biblioteca: marcan en los resultados de
  // Soulseek los que ya descargaste. Mismo Set mientras no cambien (el diagnóstico se
  // refresca a menudo y un Set nuevo repintaría todas las tarjetas).
  const libraryStemList = (diagnostics?.downloads || []).filter(isLibraryFile).map((file) => fileStem(file.path)).filter(Boolean)
  const libraryStemKey = libraryStemList.join('\n')
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const libraryNames = useMemo(() => new Set(libraryStemList), [libraryStemKey])

  // Clave en el índice de la biblioteca. Las listas importadas y las playlists de YouTube
  // o SoundCloud vienen sin enlace de Spotify: se registran por artista y título.
  const libraryKey = (track) => getSpotifyTrackId(track.spotify_url)
    || (session.provider !== 'soulseek' ? trackIdentity(track) : null)

  const isTrackDownloaded = (track) => {
    if (savedTrackKeys.has(trackIdentity(track))) return true
    const trackKey = libraryKey(track)
    if (!trackKey) return false
    if (libraryIndex?.[trackKey]) return true
    if (diagnostics?.library_index?.[trackKey]) return true
    return (diagnostics?.downloads || [])
      .filter(isLibraryFile)
      .some((file) => matchesLibraryFile(track, file))
  }

  // Archivo de la biblioteca que corresponde a la canción (ruta relativa a
  // Descargas) o null. Primero el índice (descargas hechas por la app); si no,
  // un archivo cuyo nombre contenga el título. Solo rutas que siguen existiendo.
  const libraryPaths = useMemo(
    () => new Set((diagnostics?.downloads || []).filter(isLibraryFile).map((file) => file.path)),
    [diagnostics],
  )
  const getDownloadedFile = (track) => {
    const trackKey = libraryKey(track)
    const indexed = trackKey && (libraryIndex?.[trackKey]?.path || diagnostics?.library_index?.[trackKey]?.path)
    if (indexed && (libraryPaths.size === 0 || libraryPaths.has(indexed))) return indexed
    return (diagnostics?.downloads || [])
      .filter(isLibraryFile)
      .find((file) => matchesLibraryFile(track, file))?.path || null
  }

  const toggleManualDownloaded = async (track, trackIndex) => {
    const key = trackIdentity(track)
    const wasManual = manualDownloadedTracks.has(key)
    const downloaded = !wasManual
    if (downloaded) collapseResultsIfNoPreview(trackIndex)
    setManualDownloadedTracks((current) => {
      const next = new Set(current)
      if (downloaded) next.add(key)
      else next.delete(key)
      return next
    })
    try {
      await requestJson('/api/playlist/status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ playlist_key: session.url, track_key: key, downloaded }),
      })
      toast[downloaded ? 'success' : 'info'](downloaded ? `Marcada como descargada: ${track.track_name}` : `Marcada como pendiente: ${track.track_name}`)
    } catch (err) {
      setManualDownloadedTracks((current) => {
        const next = new Set(current)
        if (wasManual) next.add(key)
        else next.delete(key)
        return next
      })
      toast.error('No se pudo guardar el estado de la canción: ' + err.message)
    }
  }

  const toggleIgnored = async (track, trackIndex) => {
    const key = trackIdentity(track)
    const wasIgnored = ignoredTracks.has(key)
    const ignored = !wasIgnored
    setIgnoredTracks((current) => {
      const next = new Set(current)
      if (ignored) next.add(key)
      else next.delete(key)
      return next
    })
    try {
      await requestJson('/api/playlist/status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ playlist_key: session.url, track_key: key, ignored }),
      })
      toast[ignored ? 'info' : 'info'](ignored ? `Ignorada: ${track.track_name}` : `Restaurada: ${track.track_name}`)
    } catch (err) {
      setIgnoredTracks((current) => {
        const next = new Set(current)
        if (wasIgnored) next.add(key)
        else next.delete(key)
        return next
      })
      toast.error('No se pudo guardar el estado: ' + err.message)
    }
  }

  return (
    <div className={active ? '' : 'hidden'}>
      {error && (
        <div className="mb-6 rounded-md border border-muted/30 bg-muted/10 px-4 py-2.5 text-sm text-muted">
          {error}
        </div>
      )}
      {reviewItem && (
        <DownloadReview
          item={reviewItem}
          position={1}
          total={reviewQueue.length}
          folder={String(reviewItem.task.path).split('/').slice(0, -1).join('/')}
          streamUrl={(path) => storedFileStreamUrl('downloads', path)}
          onKeep={keepReviewed}
          onDelete={deleteReviewed}
          onLater={deferReviewed}
        />
      )}
      <TrackList
        header={
          <>
            <h2 className="text-xl font-semibold text-fg">Revisar y descargar canciones</h2>
            <p className="mt-1 text-sm leading-relaxed text-muted">Selecciona pistas, busca versiones disponibles y elige escuchar o descargar cada resultado.</p>
            {tracks.length > 0 && downloadFolder && (
              <p className="mt-3 flex items-center gap-1.5 text-xs text-muted">
                {existingPlaylistFolder || outputFolderName.trim() ? <Folder size={13} /> : <FolderPlus size={13} />}
                Las descargas se guardan en <span className="font-medium text-fg">{downloadFolder}</span>
                <span className="text-dim">
                  {existingPlaylistFolder || outputFolderName.trim() ? '· carpeta de tu biblioteca' : '· se creará al descargar'}
                </span>
              </p>
            )}
          </>
        }
        tracks={tracks}
        singleColumn={session.provider === 'soulseek'}
        layout={session.provider === 'soulseek' && tracks.length === 1 && !tracks[0].spotify_url ? 'search' : 'card'}
        localPlaylists={localPlaylists}
        formatFilters={formatFilters}
        minBitrate={minBitrate}
        libraryNames={libraryNames}
        loading={loading}
        selected={selected}
        picks={picks}
        onTogglePick={togglePick}
        onSelectAll={selectAll}
        onDownloadSelected={downloadSelected}
        directSource={directSource}
        jobByUrl={jobByUrl}
        onDownloadSelectedDirect={downloadSelectedDirect}
        onDownloadDirect={(i) => downloadDirect([i])}
        onAutoSearchAll={() => autoSearchAll(isTrackDone)}
        getTrackSearch={getTrackSearch}
        isTrackDownloaded={isTrackDownloaded}
        getDownloadedFile={getDownloadedFile}
        onRevealFile={onRevealFile}
        manualDownloadedTracks={manualDownloadedTracks}
        ignoredTracks={ignoredTracks}
        trackIdentity={trackIdentity}
        getTrackDownloads={getTrackDownloads}
        getSpotifyTrackId={getSpotifyTrackId}
        onToggleSelect={toggleSelect}
        onToggleManualDownloaded={toggleManualDownloaded}
        onToggleIgnored={toggleIgnored}
        onUpdateQuery={updateQuery}
        onCopy={copy}
        onSearchTrack={searchAndSelect}
        pickMode={pickMode}
        formatPref={formatPref}
        expandedSearches={expandedSearches}
        onToggleExpandedSearch={toggleExpandedSearch}
        collapsedSearches={collapsedSearches}
        onToggleCollapsedSearch={toggleCollapsedSearch}
        previews={previews}
        onStartPreview={startPreview}
        onSavePreview={savePreviewToLibrary}
        quickSaveLabel={quickSaveFolder}
        onQuickSavePreview={quickSavePreview}
        onDiscardPreview={discardActivePreview}
        onCancelPreview={cancelPreview}
        onSaveSpotifyPreview={saveSpotifyPreviewToLibrary}
        storedFileStreamUrl={storedFileStreamUrl}
        storedFileUrl={storedFileUrl}
        onCancelDownload={cancelTrackDownload}
        onEmbedCover={embedDownloadCover}
        onRefreshSearch={refreshSearch}
        onCancelSearch={cancelSearch}
        onSearchSoulseek={session.provider === 'soulseek' ? undefined : onSearchSoulseek}
        onSearchExternal={onSearchExternal}
      />
      {missingFolder && (
        <div
          className="fixed inset-0 z-[280] flex items-center justify-center bg-[#000000]/70 p-4 backdrop-blur-sm"
          onClick={() => setMissingFolder(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            className="w-full max-w-md rounded-xl border border-line bg-surface p-5 shadow-[0_24px_64px_rgba(0,0,0,0.6)]"
            onClick={(event) => event.stopPropagation()}
          >
            <h3 className="text-sm font-semibold text-fg">
              No encontré la carpeta “{missingFolder.folder}”
            </h3>
            <p className="mt-2 text-xs leading-relaxed text-muted">
              La playlist “{missingFolder.playlistName}” todavía no tiene carpeta en la biblioteca.
              Podés crearla ahora o ubicar una existente — si ubicás otra, el botón
              “guardar” de esta playlist va a usar siempre esa carpeta.
            </p>
            <div className="mt-4 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => setMissingFolder(null)}
                className="rounded-full border border-line-strong px-4 py-1.5 text-xs font-medium text-fg transition-colors hover:border-[#FFFFFF]/50 hover:text-[#FFFFFF]"
              >
                cancelar
              </button>
              <button
                type="button"
                onClick={() => {
                  setRelocateFolder({ save: missingFolder.save, playlistName: missingFolder.playlistName })
                  setMissingFolder(null)
                }}
                className="rounded-full border border-line-strong px-4 py-1.5 text-xs font-medium text-fg transition-colors hover:border-[#FFFFFF]/50 hover:text-[#FFFFFF]"
              >
                elegir otra carpeta
              </button>
              <button
                type="button"
                onClick={() => {
                  missingFolder.save(missingFolder.folder)
                  setMissingFolder(null)
                }}
                className="rounded-full bg-[#1DB954] px-4 py-1.5 text-xs font-semibold text-sunken transition-colors hover:bg-[#1ed760]"
              >
                crear y guardar
              </button>
            </div>
          </div>
        </div>
      )}
      <PlaylistSelectModal
        open={Boolean(relocateFolder)}
        playlists={localPlaylists}
        title="Elegir carpeta destino"
        subtitle={relocateFolder ? `Para la playlist “${relocateFolder.playlistName}”` : ''}
        allowEmpty={false}
        allowCreate
        onClose={() => setRelocateFolder(null)}
        onSelect={(playlist) => {
          if (relocateFolder && playlist) {
            rememberFolderOverride(relocateFolder.playlistName, playlist)
            relocateFolder.save(playlist)
          }
          setRelocateFolder(null)
        }}
      />
    </div>
  )
}
