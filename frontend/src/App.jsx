import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ToastContainer, toast } from 'react-toastify'
import 'react-toastify/dist/ReactToastify.css'
import { apiUrl, request, requestJson } from './api/client'
import { SESSION_TABS, TAB_PATHS } from './utils/tabs'
import { fileStem } from './utils/resultFormat'
import AppNavbar from './components/AppNavbar'
import LibraryPanel from './components/LibraryPanel'
import PlaylistPicker from './components/PlaylistPicker'
import PlaylistSession from './components/PlaylistSession'
import SavedFoldersPanel from './components/SavedFoldersPanel'
import PlayerBar from './components/PlayerBar'
import MixerPanel from './mixer/MixerPanel'
import PlaylistTabBar from './components/PlaylistTabBar'
import { usePlayerState } from './player/usePlayer'
import SettingsPanel from './components/SettingsPanel'
import SoulseekAccountForm from './components/SoulseekAccountForm'
import SourceInput from './components/SourceInput'
import ImportListModal from './components/ImportListModal'
import ExternalDownloadPanel from './components/ExternalDownloadPanel'
import CoverPickerModal from './components/CoverPickerModal'
import MetadataReviewModal from './components/MetadataReviewModal'
import WelcomeWizard from './components/WelcomeWizard'
import SpotifyLoginPrompt from './components/SpotifyLoginPrompt'
import { FONT_BODY, isCompletedTransfer, isLibraryFile } from './constants'
import {
  loadHistory,
  loadPlaylistTabs,
  loadSearchPreferences,
  saveHistory,
  savePlaylistTabs,
  deletePlaylistSnapshot,
  saveSearchPreferences,
} from './utils/storage'
import { createImportUrl, isImportUrl } from './utils/listImport'
import { isSoundcloudShortLink, parseExternalPlaylist } from './utils/externalPlaylist'
import { FOLDER_MOVED_EVENT } from './player/fileMoves'
import { useConfig } from './hooks/useConfig'
import { useDiagnostics } from './hooks/useDiagnostics'
import { useLibraryIndex } from './hooks/useLibraryIndex'
import { useLibraryOps } from './hooks/useLibraryOps'
import { useLogs } from './hooks/useLogs'
import { useSpotifyAuth } from './hooks/useSpotifyAuth'
import { useTabNavigation } from './hooks/useTabNavigation'

const playlistTabKey = (provider, url) => `${provider || 'spotify'}::${url}`

// Identidad de una pestaña: la misma playlist de Spotify puede venir con distintos
// enlaces (?si=…, spotify:playlist:…). Se compara por el id, no por el texto pegado.
function tabIdentity(provider, url) {
  const prov = provider || 'spotify'
  const text = String(url || '').trim()
  if (prov === 'spotify') {
    const match = text.match(/playlist[/:]([A-Za-z0-9]{22})/)
    return `spotify::${match ? match[1] : text}`
  }
  return `${prov}::${text.toLowerCase()}`
}

// Quita pestañas repetidas (misma identidad), conservando la primera.
function dedupeTabs(tabs) {
  const seen = new Set()
  return tabs.filter((tab) => {
    const id = tabIdentity(tab.provider, tab.url)
    if (seen.has(id)) return false
    seen.add(id)
    return true
  })
}

// Sección de la barra superior a la que pertenece una pestaña de búsqueda.
const tabProvider = (tab) => (tab.provider === 'soulseek' ? 'soulseek' : 'spotify')

const isSpotifyLink = (text) => /(^spotify:)|(spotify\.com\/)|(spotify\.link\/)/i.test(text)

function App() {
  const [bootstrapped, setBootstrapped] = useState(false)
  // Texto del buscador de cada sección con pestañas (Spotify / Soulseek).
  const [inputUrls, setInputUrls] = useState({ spotify: '', soulseek: '' })
  const setInputFor = useCallback((provider, rawValue) => {
    if (!provider) return
    // El id interno de una lista importada no es algo que se pueda buscar: no se muestra.
    const value = isImportUrl(rawValue) ? '' : rawValue
    setInputUrls((prev) => (prev[provider] === value ? prev : { ...prev, [provider]: value }))
  }, [])
  const [coverPicker, setCoverPicker] = useState(null)
  // Vista previa de metadata de Spotify: { path, loading, error, data }.
  const [metadataReview, setMetadataReview] = useState(null)
  const topBarRef = useRef(null)
  const { now: nowPlaying } = usePlayerState()

  // Los encabezados pegajosos (p. ej. playlists de la biblioteca) se anclan justo
  // debajo de la barra superior, así que necesitan conocer su alto real.
  useEffect(() => {
    const element = topBarRef.current
    if (!element) return undefined
    const update = () => {
      document.documentElement.style.setProperty('--topbar-h', `${element.offsetHeight}px`)
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(element)
    return () => observer.disconnect()
  }, [bootstrapped])
  const [urlHistory, setUrlHistory] = useState([])
  const [spotifyPlaylists, setSpotifyPlaylists] = useState([])
  const [playlistPickerOpen, setPlaylistPickerOpen] = useState(false)
  const [playlistsLoading, setPlaylistsLoading] = useState(false)
  // Carpeta elegida manualmente para una playlist (override del nombre).
  const [folderOverrides, setFolderOverrides] = useState(() => {
    try { return JSON.parse(localStorage.getItem('playlist_folder_overrides') || '{}') } catch { return {} }
  })

  const [completedTransfersOpen, setCompletedTransfersOpen] = useState(false)
  const [pickMode, setPickMode] = useState('quality')
  const [formatPref, setFormatPref] = useState('any')
  const [minBitrate, setMinBitrate] = useState(0) // kbps; 0 = sin mínimo
  const [formatFilters, setFormatFilters] = useState(['mp3', 'wav', 'aiff', 'flac'])
  const [welcomeDismissed, setWelcomeDismissed] = useState(
    () => localStorage.getItem('welcome_dismissed') === '1'
  )
  // ---- playlist tabs ----
  const [playlistTabs, setPlaylistTabs] = useState([])
  // Pestaña activa de cada sección: al cambiar entre Spotify y Soulseek cada una recuerda la suya.
  const [activeKeys, setActiveKeys] = useState({ spotify: null, soulseek: null })
  const setActiveKeyFor = useCallback((provider, key) => {
    if (!provider) return
    setActiveKeys((prev) => (prev[provider] === key ? prev : { ...prev, [provider]: key }))
  }, [])
  const [tabRefreshTicks, setTabRefreshTicks] = useState({})
  const [sessionMeta, setSessionMeta] = useState({})
  const [seededSnapshots, setSeededSnapshots] = useState({})
  const [importOpen, setImportOpen] = useState(false)
  const closeImport = useCallback(() => setImportOpen(false), [])
  const sessionHandlers = useRef({})

  // Cargar estado inicial desde SQLite (vía API) al montar
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [tabsData, history, prefs] = await Promise.all([
        loadPlaylistTabs(),
        loadHistory(),
        loadSearchPreferences(),
      ])
      if (cancelled) return
      if (tabsData.tabs.length > 0) {
        const tabs = dedupeTabs(tabsData.tabs)
        // Limpiar el estado guardado de las pestañas repetidas que se descartan.
        tabsData.tabs
          .filter((t) => !tabs.some((kept) => kept.key === t.key))
          .forEach((t) => deletePlaylistSnapshot(t.key))
        setPlaylistTabs(tabs)
        const savedActive = tabsData.tabs.find((t) => t.key === tabsData.active)
        const savedKey = savedActive
          && tabs.find((t) => tabIdentity(t.provider, t.url) === tabIdentity(savedActive.provider, savedActive.url))?.key
        // Cada sección abre en su pestaña guardada, o en la activa global (si es suya), o en la primera.
        const resolveKey = (key) => {
          const saved = key && tabsData.tabs.find((t) => t.key === key)
          return saved && tabs.find((t) => tabIdentity(t.provider, t.url) === tabIdentity(saved.provider, saved.url))?.key
        }
        SESSION_TABS.forEach((provider) => {
          const own = tabs.filter((t) => tabProvider(t) === provider)
          const ownKey = resolveKey(tabsData.actives?.[provider])
          const active = own.find((t) => t.key === ownKey) || own.find((t) => t.key === savedKey) || own[0]
          setActiveKeyFor(provider, active ? active.key : null)
          setInputFor(provider, active ? active.url : '')
        })
      }
      setUrlHistory(history)
      setPickMode(prefs.pickMode)
      setFormatPref(prefs.formatPref)
      setFormatFilters(prefs.formatFilters)
      setMinBitrate(prefs.minBitrate)
      setBootstrapped(true)
    })()
    return () => { cancelled = true }
  }, [setActiveKeyFor, setInputFor]) // estables: solo corre al montar

  // ---- composed hooks ----
  const { navigate, activeTab } = useTabNavigation()
  // Sección con pestañas de búsqueda (spotify | soulseek), o null en las demás.
  const sessionProvider = SESSION_TABS.includes(activeTab) ? activeTab : null
  const activePlaylistKey = sessionProvider ? activeKeys[sessionProvider] : null
  // Biblioteca: vista fija a pantalla completa (sin scroll de página; solo las listas por dentro).
  const fixedView = activeTab === 'library'
  const { config, setConfig, saveConfig, savingConfig, configLoaded } = useConfig()
  // El asistente se decide UNA vez, con la configuración guardada al cargar. Si se
  // recalculara en cada tecla, desaparecería al rellenar el último campo, antes de guardar.
  const [welcomeOpen, setWelcomeOpen] = useState(null)
  if (configLoaded && welcomeOpen === null) {
    setWelcomeOpen(!config.downloads_dir || !config.soulseek_username ||
      !config.spotify_client_id || !config.spotify_client_secret_configured)
  }
  const { diagnostics, fetchDiagnostics, patchDiagnostics } = useDiagnostics()
  const libraryActive = Object.values(sessionMeta).some(
    (m) => (m?.queued || 0) + (m?.active || 0) + (m?.searches || 0) > 0
  ) || (diagnostics?.transfers || []).some((t) => !isCompletedTransfer(t))
  const { libraryIndex, fetchLibraryIndex } = useLibraryIndex({ active: libraryActive })
  const { logs, backendOnline } = useLogs()
  const { spotifyAuth, startSpotifyAuth } = useSpotifyAuth()

  const {
    deleteItem, cleanupAll, cancelTransfer, saveTemporaryPreviewToLibrary, moveLibraryFile, moveLibraryFiles, deleteLibraryFiles, renameLibraryFile, createLibraryFolder, renameLibraryFolder, deleteLibraryFolder,
  } = useLibraryOps({ fetchDiagnostics, patchDiagnostics })

  // ---- playlist tabs ----
  const openPlaylist = useCallback((rawUrl, provider, { name = '' } = {}) => {
    const target = (rawUrl || '').trim()
    if (!target) return
    const identity = tabIdentity(provider, target)
    const existing = playlistTabs.find((t) => tabIdentity(t.provider, t.url) === identity)
    const section = provider || 'spotify'
    const key = existing ? existing.key : playlistTabKey(provider, target)
    if (!existing) {
      setPlaylistTabs((prev) => (prev.some((t) => t.key === key)
        ? prev
        : [...prev, { key, url: target, provider: section, name }]))
    } else if (name && !existing.name) {
      setPlaylistTabs((prev) => prev.map((t) => (t.key === key ? { ...t, name } : t)))
    }
    // Una búsqueda de texto repetida reutiliza su pestaña (el estado de cada tab se
    // identifica por su texto) pero se vuelve a lanzar, para que "buscar" siempre haga algo.
    if (provider === 'soulseek') {
      setTabRefreshTicks((prev) => ({ ...prev, [key]: (prev[key] || 0) + 1 }))
    }
    setActiveKeyFor(section, key)
    setInputFor(section, existing ? existing.url : target)
  }, [playlistTabs, setActiveKeyFor, setInputFor])

  // Lista pegada o CSV: se abre como una playlist más, con las canciones ya puestas.
  const importList = useCallback(({ name, tracks }) => {
    const url = createImportUrl()
    setSeededSnapshots((prev) => ({ ...prev, [playlistTabKey('spotify', url)]: { tracks, playlist_name: name } }))
    openPlaylist(url, 'spotify', { name })
    setImportOpen(false)
  }, [openPlaylist])

  // Playlist pedida desde las secciones YouTube/SoundCloud: sus canciones se abren en una
  // pestaña de playlist, donde cada una se busca en Soulseek o se baja con yt-dlp.
  const openExternalPlaylist = useCallback((url, name = '') => {
    openPlaylist(url, 'spotify', { name })
    navigate(TAB_PATHS.spotify)
  }, [openPlaylist, navigate])

  // Botones de artista/álbum en las tarjetas: abre una búsqueda en la sección Soulseek.
  const searchInSoulseek = useCallback((query) => {
    const text = String(query || '').trim()
    if (!text) return
    openPlaylist(text, 'soulseek')
    if (activeTab !== 'soulseek') navigate(TAB_PATHS.soulseek)
  }, [openPlaylist, activeTab, navigate])

  // Búsqueda en YouTube/SoundCloud pedida desde una trackcard: abre esa sección con una pestaña nueva.
  const [externalSearch, setExternalSearch] = useState({})
  // Hueco en la barra superior donde YouTube/SoundCloud ponen sus pestañas de búsqueda.
  const [topTabSlot, setTopTabSlot] = useState(null)
  const searchInExternal = useCallback((source, query) => {
    const text = String(query || '').trim()
    if (!text || !TAB_PATHS[source]) return
    setExternalSearch((current) => ({ ...current, [source]: { query: text, tick: (current[source]?.tick || 0) + 1 } }))
    if (activeTab !== source) navigate(TAB_PATHS[source])
  }, [activeTab, navigate])

  const selectPlaylistTab = useCallback((key) => {
    const tab = playlistTabs.find((t) => t.key === key)
    if (!tab) return
    const provider = tabProvider(tab)
    setActiveKeyFor(provider, key)
    setInputFor(provider, tab.url)
    if (activeTab !== provider) navigate(TAB_PATHS[provider])
  }, [playlistTabs, activeTab, navigate, setActiveKeyFor, setInputFor])

  const closePlaylistTab = useCallback((key) => {
    const tab = playlistTabs.find((t) => t.key === key)
    if (!tab) return
    const provider = tabProvider(tab)
    // La que queda activa se elige entre las pestañas de la misma sección.
    const sameSection = playlistTabs.filter((t) => tabProvider(t) === provider)
    const index = sameSection.findIndex((t) => t.key === key)
    const remaining = sameSection.filter((t) => t.key !== key)
    if (activeKeys[provider] === key) {
      const fallback = remaining[Math.min(Math.max(index, 0), remaining.length - 1)]
      setActiveKeyFor(provider, fallback ? fallback.key : null)
      setInputFor(provider, fallback ? fallback.url : '')
    }
    setPlaylistTabs(playlistTabs.filter((t) => t.key !== key))
    delete sessionHandlers.current[key]
    setSessionMeta((prev) => {
      const nextMeta = { ...prev }
      delete nextMeta[key]
      return nextMeta
    })
    deletePlaylistSnapshot(key)
  }, [playlistTabs, activeKeys, setActiveKeyFor, setInputFor])

  // «Cerrar todas» cierra solo las pestañas de la sección actual.
  const closeAllPlaylistTabs = useCallback(() => {
    if (!sessionProvider) return
    const closing = new Set(playlistTabs.filter((t) => tabProvider(t) === sessionProvider).map((t) => t.key))
    closing.forEach((key) => {
      delete sessionHandlers.current[key]
      deletePlaylistSnapshot(key)
    })
    const without = (prev) => Object.fromEntries(Object.entries(prev).filter(([key]) => !closing.has(key)))
    setPlaylistTabs((prev) => prev.filter((t) => !closing.has(t.key)))
    setActiveKeyFor(sessionProvider, null)
    setInputFor(sessionProvider, '')
    setSessionMeta(without)
  }, [playlistTabs, sessionProvider, setActiveKeyFor, setInputFor])

  // "+" de la barra de pestañas: deja la actual abierta y vuelve al buscador vacío;
  // lo próximo que se busque o cargue se abre en una pestaña nueva.
  const newPlaylistTab = useCallback(() => {
    setActiveKeyFor(sessionProvider, null)
    setInputFor(sessionProvider, '')
    window.scrollTo({ top: 0, behavior: 'smooth' })
    requestAnimationFrame(() => document.getElementById('source-input')?.focus())
  }, [sessionProvider, setActiveKeyFor, setInputFor])

  const refreshPlaylistTab = useCallback((key) => {
    setTabRefreshTicks((prev) => ({ ...prev, [key]: (prev[key] || 0) + 1 }))
  }, [])

  const reorderPlaylistTab = useCallback((draggedKey, targetKey) => {
    setPlaylistTabs((prev) => {
      const draggedIndex = prev.findIndex((t) => t.key === draggedKey)
      const targetIndex = prev.findIndex((t) => t.key === targetKey)
      if (draggedIndex === -1 || targetIndex === -1) return prev

      const newTabs = [...prev]
      const [draggedTab] = newTabs.splice(draggedIndex, 1)
      newTabs.splice(targetIndex, 0, draggedTab)
      return newTabs
    })
  }, [])

  const handleSessionMeta = useCallback((key, meta) => {
    setSessionMeta((prev) => {
      const current = prev[key]
      if (current
        && current.name === meta.name
        && current.loading === meta.loading
        && current.trackCount === meta.trackCount
        && current.queued === meta.queued
        && current.active === meta.active
        && current.searches === meta.searches
        && current.quickSaveFolder === meta.quickSaveFolder) {
        return prev
      }
      return { ...prev, [key]: meta }
    })
    // Guardar el nombre real de la playlist en la pestaña: así el título
    // persiste entre sesiones aunque la sesión aún no haya cargado.
    if (meta?.name) {
      setPlaylistTabs((prev) => (prev.some((t) => t.key === key && t.name !== meta.name)
        ? prev.map((t) => (t.key === key ? { ...t, name: meta.name } : t))
        : prev))
    }
  }, [])

  const handleSessionRegister = useCallback((key, handlers) => {
    sessionHandlers.current[key] = handlers
  }, [])

  const handleHistoryAdd = useCallback((entry) => {
    if (!entry?.url) return
    setUrlHistory((prev) => {
      const next = [entry, ...prev.filter((item) => item.url !== entry.url)]
      queueMicrotask(() => saveHistory(next))
      return next
    })
  }, [])

  // Persistir tabs abiertas + activa.
  useEffect(() => {
    if (!bootstrapped) return
    // Se guarda la activa de cada sección (y la de la actual como 'active', por compatibilidad).
    savePlaylistTabs(playlistTabs, activePlaylistKey || activeKeys.spotify || activeKeys.soulseek, activeKeys)
  }, [bootstrapped, playlistTabs, activePlaylistKey, activeKeys])

  // ---- effects ----
  useEffect(() => {
    if (!bootstrapped) return
    saveSearchPreferences(pickMode, formatPref, formatFilters, minBitrate)
  }, [bootstrapped, pickMode, formatPref, formatFilters, minBitrate])

  // ---- playlist loading / picking ----
  const preview = (event) => {
    event.preventDefault()
    if (!sessionProvider) return
    const text = (inputUrls[sessionProvider] || '').trim()
    // Playlist de YouTube o SoundCloud: se carga como una de Spotify.
    if (sessionProvider === 'spotify') {
      const external = parseExternalPlaylist(text)
      if (external || isSoundcloudShortLink(text)) {
        openPlaylist(external?.url || text, 'spotify')
        return
      }
    }
    // Spotify: un enlace carga la playlist; cualquier otro texto se busca en Soulseek.
    if (sessionProvider === 'spotify' && text && !isSpotifyLink(text)) {
      setInputFor('spotify', '')
      searchInSoulseek(text)
      return
    }
    openPlaylist(text, sessionProvider)
  }

  // El modal se abre al instante (con lo que haya en memoria) y la lista se
  // refresca en segundo plano, así no hay que esperar a Spotify para verlo.
  const fetchSpotifyPlaylists = useCallback(async ({ silent = false } = {}) => {
    setPlaylistsLoading(true)
    try {
      const data = await requestJson('/api/spotify/playlists')
      setSpotifyPlaylists(data.playlists || [])
      return true
    } catch (err) {
      if (!silent) toast.error('No se pudieron cargar tus playlists: ' + err.message)
      return false
    } finally {
      setPlaylistsLoading(false)
    }
  }, [])

  const loadSpotifyPlaylists = () => {
    setPlaylistPickerOpen(true)
    fetchSpotifyPlaylists()
  }

  // Precarga silenciosa al conectar Spotify, para que el selector ya tenga datos.
  useEffect(() => {
    if (spotifyAuth.status === 'authenticated' && bootstrapped) fetchSpotifyPlaylists({ silent: true })
  }, [spotifyAuth.status, bootstrapped, fetchSpotifyPlaylists])

  const embedCoverInFile = useCallback(async (path, coverUrl) => {
    try {
      const response = await request('/api/library/cover/embed', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path, cover_url: coverUrl }),
      })
      const data = await response.json()
      if (!response.ok || data.error) throw new Error(data.error || 'No se pudo insertar la portada')
      await Promise.all([fetchDiagnostics(), fetchLibraryIndex()])
    } catch (error) {
      toast.error(`No se pudo insertar la portada: ${error.message}`)
    }
  }, [fetchDiagnostics, fetchLibraryIndex])

  const revealFile = useCallback(async (path, dir = 'downloads') => {
    try {
      await requestJson('/api/file/reveal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path, dir }),
      })
    } catch (error) {
      toast.error(`No se pudo abrir la carpeta: ${error.message}`)
    }
  }, [])

  // Abre el selector de portadas; la promesa se resuelve al cerrarlo (con o sin cambios).
  const searchAndEmbedCover = useCallback((path, dir = 'downloads') => new Promise((resolve) => {
    setCoverPicker({ path, dir, name: path.split('/').pop() || path, token: Date.now(), resolve })
  }), [])

  const closeCoverPicker = useCallback(async (applied) => {
    const picker = coverPicker
    setCoverPicker(null)
    if (applied) {
      await Promise.all([fetchDiagnostics(), fetchLibraryIndex()])
    }
    picker?.resolve?.()
  }, [coverPicker, fetchDiagnostics, fetchLibraryIndex])

  const syncLibraryBpm = useCallback(async (path) => {
    try {
      const found = await requestJson('/api/library/bpm/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path }),
      })
      await Promise.all([fetchDiagnostics(), fetchLibraryIndex()])
      if (found?.bpm) {
        const source = { deezer: 'Deezer', analysis: 'análisis del audio', tags: 'tags del archivo' }[found.source] || found.source
        toast.success(`${Math.round(Number(found.bpm))} BPM (${source}): ${path.split('/').pop()}`)
      }
    } catch (error) {
      toast.error(`No se pudo guardar el BPM: ${error.message}`)
    }
  }, [fetchDiagnostics, fetchLibraryIndex])

  const convertLibraryFileToFlac = useCallback(async (path) => {
    try {
      await requestJson('/api/library/convert-flac', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path }),
      })
      await Promise.all([fetchDiagnostics(), fetchLibraryIndex()])
    } catch (error) {
      toast.error(`No se pudo convertir a FLAC: ${error.message}`)
    }
  }, [fetchDiagnostics, fetchLibraryIndex])

  const updateLibraryBpm = useCallback(async (path, bpm) => {
    try {
      await requestJson('/api/library/bpm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path, bpm }),
      })
      await Promise.all([fetchDiagnostics(), fetchLibraryIndex()])
    } catch (error) {
      toast.error(`No se pudo guardar el BPM: ${error.message}`)
    }
  }, [fetchDiagnostics, fetchLibraryIndex])

  // Busca en Spotify y abre el antes/después; el archivo no cambia hasta aceptar.
  const searchAndUpdateMetadata = useCallback(async (path) => {
    setMetadataReview({ path, loading: true, error: '', data: null })
    try {
      const data = await requestJson('/api/library/metadata/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path }),
      })
      setMetadataReview((current) => (current?.path === path ? { path, loading: false, error: '', data } : current))
    } catch (error) {
      setMetadataReview((current) => (current?.path === path ? { path, loading: false, error: error.message, data: null } : current))
    }
  }, [])

  const applyMetadataReview = useCallback(async ({ path, trackKey, replaceCover }) => {
    try {
      await requestJson('/api/library/metadata/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path, track_key: trackKey, replace_cover: replaceCover }),
      })
      setMetadataReview(null)
      await Promise.all([fetchDiagnostics(), fetchLibraryIndex()])
    } catch (error) {
      toast.error(`No se pudo guardar la metadata: ${error.message}`)
    }
  }, [fetchDiagnostics, fetchLibraryIndex])

  const closeMetadataReview = useCallback(() => setMetadataReview(null), [])

  const updateLibraryMetadata = useCallback(async (path, trackName, artists) => {
    try {
      await requestJson('/api/library/metadata', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path, track_name: trackName, artists }),
      })
      await Promise.all([fetchDiagnostics(), fetchLibraryIndex()])
    } catch (error) {
      toast.error(`No se pudo actualizar la metadata: ${error.message}`)
    }
  }, [fetchDiagnostics, fetchLibraryIndex])

  const storedFileUrl = (dir, path) =>
    apiUrl(`/api/file/download?dir=${encodeURIComponent(dir)}&path=${encodeURIComponent(path)}`)

  const storedFileStreamUrl = (dir, path) =>
    apiUrl(`/api/file/stream?dir=${encodeURIComponent(dir)}&path=${encodeURIComponent(path)}`)

  const refreshLibrary = () => fetchDiagnostics()

  // Nueva biblioteca / cambiar de biblioteca: otra carpeta pasa a ser la raíz.
  // Se guarda como carpeta de descargas, así todo (descargas incluidas) va a ella.
  const switchLibrary = useCallback(async (root) => {
    const saved = await requestJson('/api/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ downloads_dir: root }),
    })
    setConfig((current) => ({ ...current, ...saved }))
    await Promise.all([fetchDiagnostics(), fetchLibraryIndex()])
    toast.success(`Biblioteca: ${saved.downloads_dir || root}`)
    return saved.downloads_dir || root
  }, [setConfig, fetchDiagnostics, fetchLibraryIndex])

  const validateSoulseek = useCallback(async (username, password) => {
    const data = await requestJson('/api/config/validate-soulseek', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    })
    fetchDiagnostics()
    return data
  }, [fetchDiagnostics])

  // Al mover o renombrar una carpeta, las playlists que descargaban en ella siguen haciéndolo.
  useEffect(() => {
    const follow = ({ detail: { from, to } }) => setFolderOverrides((current) => {
      const next = Object.fromEntries(Object.entries(current).map(([name, folder]) => [
        name, folder === from || folder.startsWith(`${from}/`) ? to + folder.slice(from.length) : folder,
      ]))
      // Sin carpeta elegida a mano, una playlist usa la que tiene su nombre.
      if (!from.includes('/') && !next[from]) next[from] = to
      try { localStorage.setItem('playlist_folder_overrides', JSON.stringify(next)) } catch {}
      return next
    })
    window.addEventListener(FOLDER_MOVED_EVENT, follow)
    return () => window.removeEventListener(FOLDER_MOVED_EVENT, follow)
  }, [])

  const rememberFolderOverride = (playlistName, folder) => {
    setFolderOverrides((current) => {
      const next = { ...current, [playlistName]: folder }
      try { localStorage.setItem('playlist_folder_overrides', JSON.stringify(next)) } catch {}
      return next
    })
  }

  // ---- derived values for the library / temporales panels ----
  const libraryFiles = useMemo(
    () => (diagnostics?.downloads || []).filter(isLibraryFile).sort((a, b) => a.path.localeCompare(b.path)),
    [diagnostics]
  )
  const libraryFolders = useMemo(() => diagnostics?.download_directories || [], [diagnostics])
  // Nombres (sin extensión) de la biblioteca: marcan en las carpetas lo ya descargado.
  const libraryStemKey = libraryFiles.map((file) => fileStem(file.path)).filter(Boolean).join('|')
  const libraryNames = useMemo(() => new Set(libraryStemKey ? libraryStemKey.split('|') : []), [libraryStemKey])
  // Todas las carpetas de la biblioteca, también las que están dentro de otras («House/Deep»).
  const localPlaylistNames = [...new Set([
    ...libraryFolders,
    ...libraryFiles.map((file) => file.path.split('/').slice(0, -1).join('/')),
  ].filter((path) => path && !['temp', '.incomplete'].includes(path.split('/')[0].toLowerCase())))].sort((a, b) => a.localeCompare(b))
  // Misma referencia mientras no cambien los nombres: el diagnóstico se refresca a menudo
  // y un array nuevo obligaría a repintar todas las tarjetas de canciones.
  const localPlaylistsKey = localPlaylistNames.join('\n')
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const localPlaylists = useMemo(() => localPlaylistNames, [localPlaylistsKey])

  const sectionTabs = playlistTabs.filter((t) => tabProvider(t) === sessionProvider)

  const coverByPath = useMemo(() => {
    const map = {}
    if (libraryIndex) {
      for (const entry of Object.values(libraryIndex)) {
        if (entry?.path) map[entry.path] = apiUrl(entry.cover_url || '')
      }
    }
    return map
  }, [libraryIndex])
  const coverSourceByPath = useMemo(() => {
    const map = {}
    if (libraryIndex) {
      for (const entry of Object.values(libraryIndex)) {
        if (entry?.path) map[entry.path] = entry.cover_source_url || ''
      }
    }
    return map
  }, [libraryIndex])
  const bpmByPath = useMemo(() => {
    const map = {}
    if (libraryIndex) {
      for (const entry of Object.values(libraryIndex)) {
        if (entry?.path) map[entry.path] = entry.bpm || null
      }
    }
    return map
  }, [libraryIndex])
  const _isSpotifyTrackKey = (trackKey) => typeof trackKey === 'string' && trackKey.length === 22 && !trackKey.includes(':')

  const metadataByPath = useMemo(() => {
    const map = {}
    if (libraryIndex) {
      for (const entry of Object.values(libraryIndex)) {
        const path = entry?.path
        if (!path) continue
        const existing = map[path]
        if (!existing) {
          map[path] = { trackName: entry.track_name || '', artists: entry.artists || '', __trackKey: entry.track_key || '' }
          continue
        }
        const existingComplete = existing.trackName.trim() && existing.artists.trim()
        const currentComplete = (entry.track_name || '').trim() && (entry.artists || '').trim()
        const existingIsSpotify = _isSpotifyTrackKey(existing.__trackKey)
        const currentIsSpotify = _isSpotifyTrackKey(entry.track_key)
        if (currentIsSpotify && !existingIsSpotify) {
          map[path] = { trackName: entry.track_name || '', artists: entry.artists || '', __trackKey: entry.track_key || '' }
        } else if (currentComplete && !existingComplete) {
          map[path] = { trackName: entry.track_name || '', artists: entry.artists || '', __trackKey: entry.track_key || '' }
        }
      }
    }
    return map
  }, [libraryIndex])
  const previewFiles = diagnostics?.previews || []
  const queuedDownloadCount = Object.values(sessionMeta).reduce((sum, m) => sum + (m?.queued || 0), 0)
  const activeSearchCount = Object.values(sessionMeta).reduce((sum, m) => sum + (m?.searches || 0), 0)
  const transfers = diagnostics?.transfers || []
  const activeTransfers = transfers.filter((transfer) => !isCompletedTransfer(transfer))
  const completedTransfers = transfers.filter(isCompletedTransfer)

  return (
    <div
      className={fixedView
        ? 'flex h-dvh flex-col overflow-hidden bg-bg text-fg'
        : `min-h-screen bg-bg text-fg ${nowPlaying ? 'pb-24' : ''}`}
      style={{ fontFamily: FONT_BODY, ...(fixedView ? { paddingBottom: 'var(--player-h, 0px)' } : {}) }}
    >
        {/* Barra superior fija, de borde a borde: navegación + tabs de playlists */}
        <div ref={topBarRef} data-top-bar className="sticky top-0 z-30 shrink-0 bg-bg shadow-[0_10px_30px_-12px_rgba(0,0,0,0.75),0_2px_6px_-2px_rgba(0,0,0,0.5)]">
          <AppNavbar
            activeTab={activeTab}
            navigate={navigate}
            libraryCount={libraryFiles.length}
            queuedDownloadCount={queuedDownloadCount}
            activeSearchCount={activeSearchCount}
            activeTransfers={activeTransfers}
            onCancelTransfer={cancelTransfer}
            statusProps={{ config, diagnostics, backendOnline, spotifyAuth, onStartSpotifyAuth: startSpotifyAuth }}
            logs={logs}
            sectionTabs={sectionTabs}
            activePlaylistKey={activePlaylistKey}
            sessionMeta={sessionMeta}
            selectPlaylistTab={selectPlaylistTab}
            closePlaylistTab={closePlaylistTab}
            closeAllPlaylistTabs={closeAllPlaylistTabs}
            refreshPlaylistTab={refreshPlaylistTab}
            newPlaylistTab={newPlaylistTab}
            reorderPlaylistTab={reorderPlaylistTab}
            tabSlotRef={setTopTabSlot}
          />
        </div>

      <div className={fixedView ? 'flex min-h-0 w-full flex-1 flex-col p-2' : 'w-full px-3 py-3 sm:px-4 sm:py-4'}>
        {sessionProvider && (
          <SourceInput
            provider={sessionProvider}
            url={inputUrls[sessionProvider]}
            onUrlChange={(value) => setInputFor(sessionProvider, value)}
            loading={false}
            onSubmit={preview}
            onLoadSpotifyPlaylists={loadSpotifyPlaylists}
            onImportList={() => setImportOpen(true)}
            spotifyAuthStatus={spotifyAuth.status}
            recommendProps={{
              pickMode,
              onPickModeChange: setPickMode,
              formatPref,
              onFormatPrefChange: setFormatPref,
              formatFilters,
              onFormatFiltersChange: setFormatFilters,
              minBitrate,
              onMinBitrateChange: setMinBitrate,
            }}
          />
        )}
        {importOpen && <ImportListModal onClose={closeImport} onImport={importList} />}
        <PlaylistPicker
          open={playlistPickerOpen}
          playlists={spotifyPlaylists}
          loading={playlistsLoading}
          onClose={() => setPlaylistPickerOpen(false)}
          onSelect={(chosen) => {
            setPlaylistPickerOpen(false)
            // Se abre una pestaña por playlist; la última elegida queda activa.
            // No busca en Soulseek: eso solo pasa cuando pulsas «buscar».
            chosen.forEach((playlist) => {
              openPlaylist(playlist.url, 'spotify', { name: playlist.name })
            })
          }}
        />

        {/* YouTube y SoundCloud quedan montados: una descarga en curso sigue aunque cambies de sección. */}
        {['youtube', 'soundcloud', 'bandcamp'].map((source) => (
          <div key={source} className={activeTab === source ? '' : 'hidden'}>
            <ExternalDownloadPanel
              source={source}
              active={activeTab === source}
              searchRequest={externalSearch[source]}
              onOpenPlaylist={openExternalPlaylist}
              tabSlot={topTabSlot}
              onDownloadCompleted={fetchDiagnostics}
              localPlaylists={localPlaylists}
              onSaveTemp={saveTemporaryPreviewToLibrary}
              onDeleteTemp={(path) => deleteItem(path, 'previews')}
              storedFileStreamUrl={storedFileStreamUrl}
              storedFileUrl={storedFileUrl}
              onRevealFile={(path) => revealFile(path, 'previews')}
            />
          </div>
        ))}

        {/* Queda montada: las escuchas en curso siguen aunque cambies de sección. */}
        <div className={activeTab === 'folders' ? '' : 'hidden'}>
          <SavedFoldersPanel
            localPlaylists={localPlaylists}
            fetchDiagnostics={fetchDiagnostics}
            storedFileStreamUrl={storedFileStreamUrl}
            libraryNames={libraryNames}
            onSearchSoulseek={(query) => {
              setActiveKeyFor('soulseek', null)
              setInputFor('soulseek', query)
              // TODO: disparar búsqueda automáticamente
            }}
            onSearchExternal={(source, query) => {
              setActiveKeyFor(source, null)
              setInputFor(source, query)
              // TODO: disparar búsqueda automáticamente
            }}
          />
        </div>

        {/* Queda montado: los decks siguen sonando aunque cambies de sección. */}
        <div className={activeTab === 'mixer' ? '' : 'hidden'}>
          <MixerPanel active={activeTab === 'mixer'} bpmByPath={bpmByPath} />
        </div>

        {activeTab === 'settings' && (
          <SoulseekAccountForm
            config={config}
            onChange={setConfig}
            onValidate={validateSoulseek}
            onSave={saveConfig}
          />
        )}

        {activeTab === 'settings' && (
          <SettingsPanel
            config={config}
            onChange={setConfig}
            onSave={saveConfig}
            saving={savingConfig}
            open
          />
        )}

        {/* main grid: cards + monitor */}
        <div className={fixedView ? 'flex min-h-0 flex-1 flex-col' : 'grid grid-cols-1 gap-4'}>
          {/* Las sesiones quedan montadas aunque cambies de tab para que las
              búsquedas y descargas sigan en segundo plano. */}
          <div className={`min-w-0 ${sessionProvider ? '' : 'hidden'}`}>
            {playlistTabs.map((tab) => (
              <PlaylistSession
                key={tab.key}
                session={tab}
                active={tabProvider(tab) === sessionProvider && tab.key === activePlaylistKey}
                refreshTick={tabRefreshTicks[tab.key] || 0}
                initialSnapshot={seededSnapshots[tab.key]}
                onMeta={handleSessionMeta}
                onRegister={handleSessionRegister}
                onHistoryAdd={handleHistoryAdd}
                config={config}
                diagnostics={diagnostics}
                libraryIndex={libraryIndex}
                fetchDiagnostics={fetchDiagnostics}
                localPlaylists={localPlaylists}
                folderOverrides={folderOverrides}
                rememberFolderOverride={rememberFolderOverride}
                pickMode={pickMode}
                formatPref={formatPref}
                formatFilters={formatFilters}
                minBitrate={minBitrate}
                saveTemporaryPreviewToLibrary={saveTemporaryPreviewToLibrary}
                embedCoverInFile={embedCoverInFile}
                storedFileUrl={storedFileUrl}
                storedFileStreamUrl={storedFileStreamUrl}
                onSearchSoulseek={searchInSoulseek}
                onSearchExternal={searchInExternal}
                onRevealFile={revealFile}
              />
            ))}
          </div>

          {/* monitor column */}
          <div className={activeTab !== 'library' ? 'hidden' : fixedView ? 'flex min-h-0 flex-1 flex-col' : 'min-w-0 grid grid-cols-1 gap-4'}>
            <div className={activeTab === 'library' ? 'flex min-h-0 min-w-0 flex-1 flex-col' : 'hidden'}>
              <LibraryPanel
                onCreateFolder={createLibraryFolder}
                onRenameFolder={renameLibraryFolder}
                onDeleteFolder={deleteLibraryFolder}
                config={config}
                onRefresh={refreshLibrary}
                onSwitchLibrary={switchLibrary}
                diagnostics={diagnostics}
                libraryFiles={libraryFiles}
                libraryFolders={libraryFolders}
                coverByPath={coverByPath}
                coverSourceByPath={coverSourceByPath}
                onEmbedCover={embedCoverInFile}
                onSearchCover={searchAndEmbedCover}
                onRenameFile={renameLibraryFile}
                onConvertFlac={convertLibraryFileToFlac}
                onRevealFile={(path) => revealFile(path, 'downloads')}
                bpmByPath={bpmByPath}
                onSyncBpm={syncLibraryBpm}
                onUpdateBpm={updateLibraryBpm}
                metadataByPath={metadataByPath}
                onUpdateMetadata={updateLibraryMetadata}
                onSearchMetadata={searchAndUpdateMetadata}
                onMoveFile={moveLibraryFile}
                onMoveFiles={moveLibraryFiles}
                onDeleteFiles={deleteLibraryFiles}
                storedFileStreamUrl={storedFileStreamUrl}
                onDeleteFile={deleteItem}
                transfersProps={{
                  diagnostics,
                  activeTransfers,
                  completedTransfers,
                  completedTransfersOpen,
                  onToggleCompletedTransfers: setCompletedTransfersOpen,
                  onCancelTransfer: cancelTransfer,
                }}
                temporalesProps={{
                  diagnostics,
                  onCleanupAll: cleanupAll,
                  previewFiles,
                  storedFileStreamUrl,
                  onSaveTemporaryPreview: saveTemporaryPreviewToLibrary,
                  localPlaylists,
                  onSearchCover: (path) => searchAndEmbedCover(path, 'previews'),
                  onRevealFile: (path) => revealFile(path, 'previews'),
                  onDeleteFile: deleteItem,
                }}
              />
            </div>

          </div>
        </div>
        {welcomeOpen && !welcomeDismissed && (
            <WelcomeWizard
              config={config}
              onChange={setConfig}
              onSave={saveConfig}
              saving={savingConfig}
              defaultDownloadsDir={diagnostics?.configuration?.downloads?.path}
              spotifyAuth={spotifyAuth}
              onStartSpotifyAuth={startSpotifyAuth}
              onDone={() => {
                localStorage.setItem('welcome_dismissed', '1')
                setWelcomeDismissed(true)
              }}
            />
        )}
        {/* Con el asistente abierto no: él mismo lo pregunta. */}
        <SpotifyLoginPrompt ready={configLoaded && welcomeOpen !== null && !(welcomeOpen && !welcomeDismissed)} />
        <CoverPickerModal picker={coverPicker} onClose={closeCoverPicker} />
        <MetadataReviewModal review={metadataReview} onClose={closeMetadataReview} onAccept={applyMetadataReview} />
        <PlayerBar />
        <ToastContainer
          position="top-right"
          autoClose={6000}
          theme="dark"
          newestOnTop
          closeOnClick
          pauseOnFocusLoss
          draggable
          limit={4}
          closeButton={false}
        />
      </div>
    </div>
  )
}

export default App
