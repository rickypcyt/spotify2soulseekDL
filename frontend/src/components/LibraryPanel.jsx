import { Check, ChevronDown, DownloadCloud, FolderOpen, FolderPlus, Info, LoaderCircle, RefreshCw, Trash2, X } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { toast } from 'react-toastify'
import { apiUrl, requestJson } from '../api/client'
import { useConfirm } from './ConfirmDialog.jsx'
import LibrarySidebar from './LibrarySidebar'
import BpmScanButton from './BpmScanButton'
import MetadataFixButton from './MetadataFixButton'
import RekordboxExportButton from './RekordboxExportButton'
import LibraryTrackInfo from './LibraryTrackInfo'
import LibraryTrackList from './LibraryTrackList'
import PlaylistSelectModal from './PlaylistSelectModal'
import TransfersPanel from './TransfersPanel'
import { buildPlaylists } from '../player/buildPlaylists'
import { normalizeSearchText } from '../utils/spotify'
import { usePlayerState } from '../player/usePlayer'
import { FOLDER_MOVED_EVENT } from '../player/fileMoves'
import { FONT_MONO, buildFolderTree } from '../constants'
import { ALL_KEY, ROOT_KEY, TEMP_KEY, TEMP_PLAYLIST, TEMP_SOURCE, canMoveFolder, childFolders, collectFiles, filesForKey, keyOfFile, labelForKey, nodeAt } from '../utils/libraryView'
import { readSort, saveSort, sortFiles } from '../utils/libraryColumns'

const VIEW_KEY = 'soulseek.library.view'
const ROOTS_KEY = 'soulseek.library.roots'

// Bibliotecas usadas antes: se puede volver a cualquiera con un clic.
function readRoots() {
  try {
    const list = JSON.parse(window.localStorage.getItem(ROOTS_KEY) || '[]')
    return Array.isArray(list) ? list.filter((item) => typeof item === 'string' && item) : []
  } catch {
    return []
  }
}

function saveRoots(list) {
  try {
    window.localStorage.setItem(ROOTS_KEY, JSON.stringify(list))
  } catch {
    // solo dura esta sesión
  }
}

const sameRoot = (a, b) => String(a || '').replace(/[\\/]+$/, '').toLowerCase() === String(b || '').replace(/[\\/]+$/, '').toLowerCase()
const rootLabel = (root) => String(root || '').split(/[\\/]/).filter(Boolean).pop() || root
const SIDEBAR_W_KEY = 'soulseek.library.sidebarWidth'
const SIDEBAR_W_DEFAULT = 272
const SIDEBAR_W_MIN = 180
const SIDEBAR_W_MAX = 560
const DETAILS_DIALOG_ID = 'library-track-details'

function readSidebarWidth() {
  try {
    const value = Number(window.localStorage.getItem(SIDEBAR_W_KEY))
    return Number.isFinite(value) ? Math.min(SIDEBAR_W_MAX, Math.max(SIDEBAR_W_MIN, value)) : SIDEBAR_W_DEFAULT
  } catch {
    return SIDEBAR_W_DEFAULT
  }
}

function readView() {
  try {
    return window.localStorage.getItem(VIEW_KEY) || ALL_KEY
  } catch {
    return ALL_KEY
  }
}

/** Todas las rutas de carpeta del árbol (para «Mover a…»). */
function allFolderPaths(node, prefix = '') {
  return Object.entries(node.folders)
    .sort(([a], [b]) => a.localeCompare(b))
    .flatMap(([name, child]) => {
      const path = prefix ? `${prefix}/${name}` : name
      return [path, ...allFolderPaths(child, path)]
    })
}

export default function LibraryPanel({
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
  config,
  onRefresh,
  diagnostics,
  libraryFiles,
  libraryFolders,
  coverByPath,
  coverSourceByPath,
  onEmbedCover,
  onSearchCover,
  onRenameFile,
  onConvertFlac,
  onRevealFile,
  bpmByPath,
  onSyncBpm,
  onUpdateBpm,
  metadataByPath,
  onUpdateMetadata,
  onSearchMetadata,
  onMoveFile,
  onMoveFiles,
  onDeleteFiles,
  storedFileStreamUrl,
  onDeleteFile,
  transfersProps,
  temporalesProps,
  onSwitchLibrary,
}) {
  const confirm = useConfirm()
  const [trayOpen, setTrayOpen] = useState(false) // bandeja de descargas en curso
  const trayRef = useRef(null)

  // Bibliotecas: cambiar de carpeta raíz. La nueva funciona igual que la principal
  // (playlists, mover, borrar, metadatos, BPM…): es la biblioteca activa.
  const [rootDraft, setRootDraft] = useState('')
  const [rootPickerOpen, setRootPickerOpen] = useState(false) // formulario «Nueva biblioteca»
  const [rootMenuOpen, setRootMenuOpen] = useState(false)
  const [knownRoots, setKnownRoots] = useState(readRoots)
  const [switching, setSwitching] = useState(false)
  const [switchError, setSwitchError] = useState('')
  const rootMenuRef = useRef(null)

  // Navegación y selección
  const [viewKey, setViewKeyState] = useState(readView)
  const [search, setSearch] = useState('')
  // Dónde busca el buscador: la lista abierta o toda la biblioteca.
  const [searchScope, setSearchScope] = useState('all')
  // Orden de la tabla (clic en una cabecera): se aplica aquí para que Shift+clic
  // seleccione el mismo tramo que se ve.
  const [sort, setSortState] = useState(readSort)
  const setSort = useCallback((next) => {
    setSortState(next)
    saveSort(next)
  }, [])
  const [selection, setSelection] = useState(() => new Set())
  const [anchorIndex, setAnchorIndex] = useState(null)
  const [activePath, setActivePath] = useState(null)
  // Detalles de la canción: modal que se abre con el botón «Detalles».
  const [detailsOpen, setDetailsOpen] = useState(false)
  const [folderToMove, setFolderToMove] = useState(null) // ruta de la carpeta que se va a mover
  const [moveRequest, setMoveRequest] = useState(null) // { dir, paths }
  const [sidebarWidth, setSidebarWidth] = useState(readSidebarWidth)
  const sidebarWidthRef = useRef(sidebarWidth)
  useEffect(() => {
    sidebarWidthRef.current = sidebarWidth
  }, [sidebarWidth])

  // Arrastre del borde del sidebar: ajusta --sbw y lo recuerda.
  const startSidebarDrag = useCallback((event) => {
    event.preventDefault()
    const startX = event.clientX
    const startW = sidebarWidthRef.current
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'
    const onMove = (moveEvent) => {
      const next = Math.min(SIDEBAR_W_MAX, Math.max(SIDEBAR_W_MIN, startW + (moveEvent.clientX - startX)))
      sidebarWidthRef.current = next
      setSidebarWidth(next)
    }
    const onUp = () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
      try {
        window.localStorage.setItem(SIDEBAR_W_KEY, String(sidebarWidthRef.current))
      } catch {
        // solo dura esta sesión
      }
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }, [])

  const transferCount = transfersProps?.activeTransfers?.length || 0

  const tree = useMemo(() => buildFolderTree(libraryFiles, libraryFolders), [libraryFiles, libraryFolders])

  // Temporales: previews y descargas sin guardar, mostradas como una playlist más.
  const hasTemp = Boolean(temporalesProps)
  const previewFiles = temporalesProps?.previewFiles
  const tempFiles = useMemo(() => (previewFiles || [])
    .map((file) => ({ ...file, dir: 'previews', name: file.path.split('/').pop() || file.path }))
    .sort((a, b) => a.name.localeCompare(b.name)), [previewFiles])
  const tempCoverFor = useCallback((path) => apiUrl(`/api/library/cover?dir=previews&path=${encodeURIComponent(path)}`), [])
  const tempStreamUrlFor = useCallback((path) => storedFileStreamUrl('previews', path), [storedFileStreamUrl])

  // Si la playlist vista desaparece (borrada o movida), se vuelve a «Todas».
  const effectiveKey = viewKey === ALL_KEY
      || (viewKey === TEMP_KEY && hasTemp)
      || (viewKey === ROOT_KEY && tree.files.length > 0)
      || (viewKey !== ROOT_KEY && nodeAt(tree, viewKey))
      ? viewKey
      : ALL_KEY

  const clearSelection = useCallback(() => {
    setSelection(new Set())
    setAnchorIndex(null)
  }, [])

  const openView = useCallback((key) => {
    setViewKeyState(key)
    setSearch('')
    setSelection(new Set())
    setAnchorIndex(null)
    try {
      window.localStorage.setItem(VIEW_KEY, key)
    } catch {
      // solo dura esta sesión
    }
  }, [])

  // Si se renombra o mueve la playlist abierta (desde su cabecera o el lateral),
  // la vista la sigue hasta su nuevo nombre en vez de volver a «Todas».
  useEffect(() => {
    const follow = (event) => {
      const { from, to } = event.detail || {}
      if (!from || !to) return
      setViewKeyState((current) => {
        if (current !== from && !current.startsWith(`${from}/`)) return current
        const next = to + current.slice(from.length)
        try {
          window.localStorage.setItem(VIEW_KEY, next)
        } catch {
          // solo dura esta sesión
        }
        return next
      })
    }
    window.addEventListener(FOLDER_MOVED_EVENT, follow)
    return () => window.removeEventListener(FOLDER_MOVED_EVENT, follow)
  }, [])

  const normalizedSearch = normalizeSearchText(search)
  const isTempView = effectiveKey === TEMP_KEY
  // Buscar en toda la biblioteca no aplica a Temporales (no forman parte de ella).
  const searchingAll = Boolean(normalizedSearch) && searchScope === 'all' && !isTempView
  // Texto normalizado de cada canción, calculado una vez (no en cada tecla).
  const haystackCache = useMemo(() => new Map(), [metadataByPath])
  const haystackOf = useCallback((file) => {
    let haystack = haystackCache.get(file.path)
    if (haystack === undefined) {
      const metadata = metadataByPath?.[file.path] || {}
      haystack = normalizeSearchText(`${file.path} ${metadata.trackName || ''} ${metadata.artists || ''}`)
      haystackCache.set(file.path, haystack)
    }
    return haystack
  }, [haystackCache, metadataByPath])
  const viewFiles = useMemo(() => {
    const files = effectiveKey === TEMP_KEY
      ? tempFiles
      : filesForKey(tree, searchingAll ? ALL_KEY : effectiveKey)
    const sortMetadata = effectiveKey === TEMP_KEY ? undefined : metadataByPath
    const playlistLabel = (path) => labelForKey(keyOfFile(path))
    if (!normalizedSearch) return sortFiles(files, sort, sortMetadata, playlistLabel)
    // Cada palabra debe aparecer (en cualquier orden) en título, artistas o ruta;
    // sin distinguir mayúsculas ni acentos.
    const words = normalizedSearch.split(' ')
    const found = files.filter((file) => {
      const haystack = haystackOf(file)
      return words.every((word) => haystack.includes(word))
    })
    return sortFiles(found, sort, sortMetadata, playlistLabel)
  }, [tree, tempFiles, effectiveKey, normalizedSearch, searchingAll, haystackOf, sort, metadataByPath])

  // Escape quita la selección.
  useEffect(() => {
    const onKey = (event) => {
      if (event.key !== 'Escape' || trayOpen) return
      // Con otro diálogo encima (portada, metadata, confirmar…), Escape es suyo.
      const dialogs = document.querySelectorAll('[aria-modal="true"]')
      const onlyDetails = dialogs.length === 0 || (dialogs.length === 1 && dialogs[0].id === DETAILS_DIALOG_ID)
      if (!onlyDetails) return
      if (detailsOpen) setDetailsOpen(false)
      else clearSelection()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [clearSelection, trayOpen, detailsOpen])

  // Botón «Detalles» de una fila: la selecciona y abre el panel.
  const showDetails = (file, index) => {
    if (!selection.has(file.path)) {
      setSelection(new Set([file.path]))
      setAnchorIndex(index)
    }
    setActivePath(file.path)
    setDetailsOpen(true)
  }
  // Clic derecho → «Editar metadatos»: abre el panel y su editor de título/artista.
  const [editMetadataRequest, setEditMetadataRequest] = useState(null)
  const clearEditMetadataRequest = useCallback(() => setEditMetadataRequest(null), [])
  const editMetadata = (file, index) => {
    showDetails(file, index)
    setEditMetadataRequest(file.path)
  }

  const onRowClick = (file, index, event) => {
    if (event.shiftKey && anchorIndex !== null) {
      const [from, to] = anchorIndex < index ? [anchorIndex, index] : [index, anchorIndex]
      setSelection(new Set(viewFiles.slice(from, to + 1).map((item) => item.path)))
    } else if (event.ctrlKey || event.metaKey) {
      setSelection((current) => {
        const next = new Set(current)
        if (next.has(file.path)) next.delete(file.path)
        else next.add(file.path)
        return next
      })
      setAnchorIndex(index)
    } else {
      setSelection(new Set([file.path]))
      setAnchorIndex(index)
      // El doble clic para reproducir lo gestiona la fila (onDoubleClick).
    }
    setActivePath(file.path)
  }

  // La biblioteca actual siempre figura en la lista.
  const currentRoot = config.downloads_dir || ''
  const roots = useMemo(() => {
    const list = [...knownRoots]
    if (currentRoot && !list.some((root) => sameRoot(root, currentRoot))) list.unshift(currentRoot)
    return list
  }, [knownRoots, currentRoot])
  useEffect(() => {
    if (currentRoot && !knownRoots.some((root) => sameRoot(root, currentRoot))) {
      const next = [currentRoot, ...knownRoots]
      setKnownRoots(next)
      saveRoots(next)
    }
  }, [currentRoot, knownRoots])

  // Cierra el menú de bibliotecas al hacer clic fuera.
  useEffect(() => {
    if (!rootMenuOpen) return
    const onDown = (event) => {
      if (rootMenuRef.current && !rootMenuRef.current.contains(event.target)) setRootMenuOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [rootMenuOpen])

  async function switchRoot(root) {
    const target = String(root || '').trim()
    if (!target || sameRoot(target, currentRoot) || !onSwitchLibrary) {
      setRootMenuOpen(false)
      return
    }
    setSwitching(true)
    setSwitchError('')
    try {
      const saved = await onSwitchLibrary(target)
      const next = [saved, ...knownRoots.filter((item) => !sameRoot(item, saved))]
      setKnownRoots(next)
      saveRoots(next)
      setRootPickerOpen(false)
      setRootMenuOpen(false)
      setRootDraft('')
      setActivePath(null)
      openView(ALL_KEY)
    } catch (err) {
      setSwitchError(err.message || 'No se pudo abrir la biblioteca')
    } finally {
      setSwitching(false)
    }
  }

  function forgetRoot(root) {
    const next = knownRoots.filter((item) => !sameRoot(item, root))
    setKnownRoots(next)
    saveRoots(next)
  }

  const [pickingFolder, setPickingFolder] = useState(false)
  async function browseNewRoot() {
    setPickingFolder(true)
    setSwitchError('')
    try {
      const data = await requestJson('/api/system/pick-folder', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ initial: rootDraft.trim() || currentRoot || '' }),
      })
      if (data?.path) setRootDraft(data.path)
    } catch (err) {
      setSwitchError(err.message || 'No se pudo abrir el selector de carpetas')
    } finally {
      setPickingFolder(false)
    }
  }

  function submitNewRoot(event) {
    event.preventDefault()
    switchRoot(rootDraft)
  }

  const coverFor = useCallback((path) => coverByPath?.[path] || apiUrl(`/api/library/cover?path=${encodeURIComponent(path)}`), [coverByPath])
  const streamUrlFor = useCallback((path) => storedFileStreamUrl('downloads', path), [storedFileStreamUrl])

  // Playlists para el reproductor global (sin filtrar por la búsqueda).
  const player = usePlayerState()
  const playerActions = player.actions
  const sourceId = 'library'
  useEffect(() => {
    playerActions.registerMover(sourceId, onMoveFile)
  }, [playerActions, sourceId, onMoveFile])

  const playerPlaylists = useMemo(() => buildPlaylists(tree, {
    streamUrlFor,
    coverUrlFor: coverFor,
    metadataFor: (path) => metadataByPath?.[path],
  }), [tree, streamUrlFor, coverFor, metadataByPath])

  // Solo se registra si el contenido cambió de verdad (el sondeo renueva las listas
  // aunque no haya cambios, y cada registro redibuja a los consumidores del reproductor).
  const playerSignature = useMemo(
    () => `${sourceId}|${playerPlaylists.map((entry) => (
      `${entry.name}\u0001${entry.items.map((song) => `${song.path}\u0002${song.title}\u0002${song.artist}\u0002${song.coverUrl}`).join('\u0003')}`
    )).join('\u0004')}`,
    [sourceId, playerPlaylists],
  )
  const registeredSignature = useRef('')
  useEffect(() => {
    if (registeredSignature.current === playerSignature) return
    registeredSignature.current = playerSignature
    playerActions.registerSource(sourceId, playerPlaylists)
  }, [playerActions, sourceId, playerPlaylists, playerSignature])

  // Temporales en el reproductor: su propia fuente con una sola playlist.
  const tempPlaylists = useMemo(() => buildPlaylists({ files: tempFiles, folders: {} }, {
    streamUrlFor: tempStreamUrlFor,
    coverUrlFor: tempCoverFor,
  }).map((entry) => ({ ...entry, name: TEMP_PLAYLIST })), [tempFiles, tempStreamUrlFor, tempCoverFor])
  const tempSignature = tempFiles.map((file) => file.path).join('\u0001')
  const registeredTemp = useRef(null)
  useEffect(() => {
    if (!hasTemp || registeredTemp.current === tempSignature) return
    registeredTemp.current = tempSignature
    playerActions.registerSource(TEMP_SOURCE, tempPlaylists)
  }, [playerActions, hasTemp, tempPlaylists, tempSignature])
  useEffect(() => {
    if (hasTemp) playerActions.registerMover(TEMP_SOURCE, (source, folder) => onMoveFile({ dir: 'previews', path: source.path }, folder))
  }, [playerActions, hasTemp, onMoveFile])

  // Mover / borrar (una o varias)
  const folderPaths = useMemo(() => allFolderPaths(tree), [tree])
  // Un temporal necesita una playlist con nombre: «Sin playlist» no es un destino válido para él.
  const dropFiles = (files, target) => {
    const valid = target ? files : files.filter((file) => file.dir !== 'previews')
    if (valid.length < files.length) toast.info('Los temporales se guardan en una playlist: suéltalos sobre una con nombre')
    if (valid.length) onMoveFiles(valid, target)
  }
  const viewDir = isTempView ? 'previews' : 'downloads'
  const viewSourceId = isTempView ? TEMP_SOURCE : sourceId
  const requestMove = (paths) => setMoveRequest({ dir: viewDir, paths })
  const requestDelete = async (paths) => {
    const label = paths.length === 1 ? `¿Borrar ${paths[0].split('/').pop()}?` : `¿Borrar ${paths.length} canciones?`
    if (!await confirm(label, { title: 'Borrar', confirmLabel: 'Borrar' })) return
    // Si se borra la canción que suena, encadena la siguiente de la cola
    // (saltando las que también se borran) para no quedarse en pausa.
    if (player.now?.sourceId === viewSourceId && paths.includes(player.now.path)) {
      const queue = player.queue || []
      const currentIndex = queue.findIndex((entry) => entry.path === player.now.path)
      const deleted = new Set(paths)
      const target = queue.slice(currentIndex + 1).find((entry) => !deleted.has(entry.path))
        || queue.slice(0, currentIndex).find((entry) => !deleted.has(entry.path))
      if (target) playerActions.play(viewSourceId, player.now.playlist, target.path)
      else playerActions.stop()
    }
    clearSelection()
    if (paths.includes(activePath)) setActivePath(null)
    if (paths.length === 1) onDeleteFile(paths[0], viewDir)
    else onDeleteFiles(paths, viewDir)
  }

  // Tecla Supr/Delete: borra las canciones seleccionadas (con confirmación).
  const rootRef = useRef(null)
  const deleteKeyRef = useRef(null)
  deleteKeyRef.current = () => {
    if (selection.size === 0) return
    requestDelete([...selection])
  }
  useEffect(() => {
    const onKey = (event) => {
      if (event.key !== 'Delete' || event.repeat || event.ctrlKey || event.altKey || event.metaKey) return
      // Solo con la biblioteca visible y sin escribir en un campo ni con otro diálogo abierto.
      if (!rootRef.current || rootRef.current.offsetParent === null) return
      const target = event.target
      if (target instanceof HTMLElement && (target.isContentEditable || target.closest('input, textarea, select'))) return
      const dialogs = document.querySelectorAll('[aria-modal="true"]')
      if (dialogs.length > 1 || (dialogs.length === 1 && dialogs[0].id !== DETAILS_DIALOG_ID)) return
      event.preventDefault()
      deleteKeyRef.current?.()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  // Panel de detalles: la canción pulsada y, si no hay ninguna, la que suena.
  const allFiles = useMemo(() => collectFiles(tree), [tree])
  const lookupFiles = isTempView ? tempFiles : allFiles
  const clickedFile = activePath ? lookupFiles.find((file) => file.path === activePath) || null : null
  const playingFile = player.now?.sourceId === viewSourceId
    ? lookupFiles.find((file) => file.path === player.now.path) || null
    : null
  const activeFile = clickedFile || playingFile
  // Si no hay canción pulsada ni sonando, los detalles muestran la primera de la lista.
  const panelFile = activeFile || lookupFiles[0] || null
  const showInfo = Boolean(panelFile) && detailsOpen
  const infoCardProps = isTempView ? {
    onRevealFile: temporalesProps?.onRevealFile,
    onSearchCover: temporalesProps?.onSearchCover,
  } : panelFile ? {
    streamUrl: streamUrlFor(panelFile.path),
    coverSourceUrl: coverSourceByPath?.[panelFile.path] || '',
    onRevealFile,
    // El tag del archivo manda; la base de datos solo cubre archivos aún sin leer.
    bpm: panelFile.bpm || bpmByPath?.[panelFile.path] || null,
    onEmbedCover,
    onSearchCover,
    onRenameFile,
    onConvertFlac,
    onSyncBpm,
    onUpdateBpm,
    onUpdateMetadata,
    onSearchMetadata,
    editMetadataRequest,
    onEditMetadataHandled: clearEditMetadataRequest,
  } : {}
  const infoPanel = (
    <LibraryTrackInfo
      file={panelFile}
      selectionCount={selection.size}
      coverUrl={panelFile ? (isTempView ? tempCoverFor : coverFor)(panelFile.path) : ''}
      metadata={panelFile && !isTempView ? metadataByPath?.[panelFile.path] || {} : {}}
      sourceId={viewSourceId}
      temp={isTempView}
      cardProps={infoCardProps}
      onOpenPlaylist={openView}
      onMoveRequest={() => requestMove(selection.size > 1 ? [...selection] : panelFile ? [panelFile.path] : [])}
      onDeleteRequest={() => requestDelete(selection.size > 1 ? [...selection] : panelFile ? [panelFile.path] : [])}
      onClearSelection={clearSelection}
      onClose={() => setDetailsOpen(false)}
    />
  )

  // Mover una carpeta entera: a otra carpeta o, con target vacío, fuera de la suya.
  const moveFolder = (path, target) => {
    const name = path.split('/').pop()
    onRenameFolder(path, target ? `${target}/${name}` : name)
  }

  const movePaths = moveRequest?.paths || null
  const moveCandidates = !moveRequest
    ? []
    : moveRequest.dir === 'previews'
      ? folderPaths
      : folderPaths.filter((path) => movePaths.some((file) => !file.startsWith(`${path}/`) || file.slice(path.length + 1).includes('/')))

  return (
    <div ref={rootRef} className="flex h-full min-h-0 w-full min-w-0 flex-1 flex-col gap-2">
      {/* Cabecera compacta */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface px-3 py-2">
        <div ref={rootMenuRef} className="relative min-w-0">
          <button
            type="button"
            onClick={() => setRootMenuOpen((open) => !open)}
            aria-expanded={rootMenuOpen}
            aria-haspopup="menu"
            title="Cambiar de biblioteca"
            className="flex min-w-0 items-center gap-1.5 rounded-md text-left hover:text-fg"
          >
            <h2 className="truncate text-base font-semibold text-fg">
              Biblioteca{roots.length > 1 && currentRoot ? ` · ${rootLabel(currentRoot)}` : ''}
            </h2>
            {switching ? <LoaderCircle size={14} className="shrink-0 animate-spin text-muted" /> : <ChevronDown size={14} className="shrink-0 text-muted" />}
          </button>
          <p className="max-w-xl truncate text-xs text-muted" title={currentRoot} style={{ fontFamily: FONT_MONO }}>
            {currentRoot || 'sin configurar'}
          </p>
          {rootMenuOpen && (
            <div
              role="menu"
              aria-label="Bibliotecas"
              className="absolute left-0 top-full z-30 mt-2 w-[min(92vw,420px)] rounded-xl border border-line bg-surface p-1.5 shadow-[0_18px_48px_rgba(0,0,0,0.55)]"
            >
              <p className="px-2.5 pb-1 pt-1.5 text-[11px] uppercase tracking-wide text-dim">Bibliotecas</p>
              {roots.map((root) => {
                const active = sameRoot(root, currentRoot)
                return (
                  <div key={root} className={`group flex items-center gap-1 rounded-lg ${active ? 'bg-line' : 'hover:bg-line'}`}>
                    <button
                      type="button"
                      role="menuitem"
                      disabled={switching}
                      onClick={() => switchRoot(root)}
                      className="flex min-w-0 flex-1 items-center gap-2 px-2.5 py-2 text-left"
                      title={root}
                    >
                      <span className="flex w-4 shrink-0 justify-center">{active && <Check size={14} className="text-accent" />}</span>
                      <span className="min-w-0">
                        <span className="block truncate text-sm text-fg">{rootLabel(root)}</span>
                        <span className="block truncate text-[11px] text-muted" style={{ fontFamily: FONT_MONO }}>{root}</span>
                      </span>
                    </button>
                    {!active && (
                      <button
                        type="button"
                        onClick={() => forgetRoot(root)}
                        title="Quitar de la lista (no borra nada)"
                        aria-label={`Quitar ${rootLabel(root)} de la lista`}
                        className="btn-icon mr-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-md !p-0 text-dim opacity-0 hover:text-fg group-hover:opacity-100"
                      >
                        <X size={13} />
                      </button>
                    )}
                  </div>
                )
              })}
              <div className="my-1 border-t border-line" />
              <button
                type="button"
                role="menuitem"
                onClick={() => { setRootMenuOpen(false); setRootPickerOpen(true); setSwitchError('') }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm text-fg hover:bg-line"
              >
                <FolderPlus size={15} className="text-accent" /> Nueva biblioteca…
              </button>
            </div>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {(
            <button
              type="button"
              onClick={() => setDetailsOpen(!detailsOpen)}
              aria-pressed={detailsOpen}
              title={detailsOpen ? 'Ocultar detalles' : 'Mostrar detalles de la canción'}
              className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-sm transition-colors ${
                detailsOpen
                  ? '!border-accent/60 !bg-line text-fg'
                  : 'border-line text-muted hover:bg-line hover:text-fg'
              }`}
            >
              <Info size={15} className={detailsOpen ? 'text-accent' : ''} />
              <span className="hidden lg:inline">Detalles</span>
            </button>
          )}
          {transfersProps && (
            <div ref={trayRef} className="relative flex items-center gap-2">
              <button
                type="button"
                onClick={() => setTrayOpen((open) => !open)}
                aria-expanded={trayOpen}
                title="Descargas en curso y en cola"
                aria-label="Descargas"
                className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-sm transition-colors ${
                  trayOpen
                    ? '!border-accent/60 !bg-line text-fg'
                    : 'border-line text-muted hover:bg-line hover:text-fg'
                }`}
              >
                <DownloadCloud size={15} className={transferCount > 0 ? 'text-accent' : ''} />
                <span className="hidden lg:inline">Descargas</span>
                <span
                  className={`rounded-full border px-2 py-px text-xs ${transferCount > 0 ? 'border-accent/50 text-accent' : 'border-line-strong text-dim'}`}
                  style={{ fontFamily: FONT_MONO }}
                >
                  {transferCount}
                </span>
              </button>
              {trayOpen && (
                <div
                  role="dialog"
                  aria-label="Descargas"
                  className="absolute right-0 top-full z-30 mt-2 max-h-[min(70vh,640px)] w-[min(94vw,500px)] overflow-y-auto rounded-2xl border border-line bg-surface p-4 shadow-[0_18px_48px_rgba(0,0,0,0.55)]"
                >
                  <h3 className="mb-3 text-sm font-semibold text-fg">Descargas en curso y en cola</h3>
                  <TransfersPanel {...transfersProps} embedded />
                </div>
              )}
            </div>
          )}
          <MetadataFixButton onFinished={onRefresh} />
          <BpmScanButton onFinished={onRefresh} />
          <RekordboxExportButton />
          <button
            type="button"
            onClick={() => { setRootPickerOpen((open) => !open); setSwitchError('') }}
            aria-expanded={rootPickerOpen}
            title="Nueva biblioteca: abre otra carpeta como biblioteca completa"
            aria-label="Nueva biblioteca"
            className="flex items-center gap-2 rounded-lg border border-line px-3 py-2 text-sm text-muted transition-colors hover:bg-line hover:text-fg"
          >
            <FolderPlus size={15} /> <span className="hidden lg:inline">Nueva biblioteca</span>
          </button>
          <button
            type="button"
            onClick={onRefresh}
            title="Actualizar"
            aria-label="Actualizar biblioteca"
            className="flex h-9 w-9 items-center justify-center rounded-lg border border-line !p-0 text-muted transition-colors hover:bg-line hover:text-fg"
          >
            <RefreshCw size={15} />
          </button>
        </div>
      </div>

      {rootPickerOpen && (
        <form onSubmit={submitNewRoot} className="rounded-xl border border-line bg-surface p-4">
          <label htmlFor="new-library-root" className="text-sm font-medium text-fg">Nueva biblioteca</label>
          <p className="mt-0.5 text-xs text-muted">
            Elige la carpeta con «Examinar…» o pega su ruta completa (p. ej. <span style={{ fontFamily: FONT_MONO }}>D:\Música\DJ</span>). Se abre como una biblioteca normal:
            sus subcarpetas son playlists y puedes mover, borrar, editar metadatos y descargar en ella. Si no existe, se crea.
            Puedes volver a la anterior desde el menú «Biblioteca».
          </p>
          <div className="mt-3 flex flex-col gap-3 sm:flex-row">
            <button
              type="button"
              onClick={browseNewRoot}
              disabled={switching || pickingFolder}
              className="flex items-center justify-center gap-2 rounded-lg border border-line px-4 py-2.5 text-sm font-medium text-fg transition-colors hover:bg-line disabled:cursor-not-allowed disabled:opacity-50"
            >
              {pickingFolder ? <LoaderCircle size={15} className="animate-spin" /> : <FolderOpen size={15} />}
              Examinar…
            </button>
            <input
              id="new-library-root"
              autoFocus
              value={rootDraft}
              onChange={(event) => setRootDraft(event.target.value)}
              placeholder="C:\ruta\a\mi\musica"
              className="min-w-0 flex-1 rounded-lg border border-line bg-sunken px-3.5 py-2.5 text-sm text-fg placeholder-dim outline-none focus:border-accent/70"
              style={{ fontFamily: FONT_MONO }}
            />
            <button
              type="submit"
              disabled={switching || !rootDraft.trim()}
              className="flex items-center justify-center gap-2 rounded-lg bg-[#FFFFFF] px-5 py-2.5 text-sm font-medium text-surface transition-colors hover:bg-fg disabled:cursor-not-allowed disabled:opacity-50"
            >
              {switching && <LoaderCircle size={15} className="animate-spin" />}
              {switching ? 'Abriendo…' : 'Abrir biblioteca'}
            </button>
          </div>
        </form>
      )}

      {switchError && <p className="rounded-lg border border-red-400/40 bg-red-400/10 px-3.5 py-2 text-sm text-red-300">{switchError}</p>}

      {!diagnostics ? (
        <p className="text-sm text-muted" style={{ fontFamily: FONT_MONO }}>cargando…</p>
      ) : (
        <div className="flex min-h-0 flex-1 gap-2">
          <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2 md:flex-row">
          {(
            <div
              className="relative grid min-h-0 min-w-0 max-h-[45vh] md:max-h-none md:w-[min(var(--sbw),38%)] md:shrink-0 lg:w-[var(--sbw)]"
              style={{ '--sbw': `${sidebarWidth}px` }}
            >
              <LibrarySidebar
                tree={tree}
                selectedKey={effectiveKey}
                onSelect={openView}
                coverFor={coverFor}
                onDropFiles={dropFiles}
                onCreateFolder={onCreateFolder}
                onRenameFolder={onRenameFolder}
                onMoveFolder={moveFolder}
                onMoveFolderRequest={setFolderToMove}
                onDeleteFolder={onDeleteFolder}
                tempCount={hasTemp ? tempFiles.length : null}
                onCleanupTemp={temporalesProps?.onCleanupAll}
                sourceId={sourceId}
              />
              <div
                onMouseDown={startSidebarDrag}
                title="Arrastrar para ajustar el ancho"
                aria-hidden="true"
                className="absolute -right-1.5 top-0 hidden h-full w-3 cursor-col-resize md:block"
              />
            </div>
          )}
          {(
            <div className="grid min-h-0 min-w-0 flex-1">
              <LibraryTrackList
                viewKey={effectiveKey}
                files={viewFiles}
                childKeys={childFolders(tree, effectiveKey)}
                onOpenChild={openView}
                coverFor={isTempView ? tempCoverFor : coverFor}
                metadataByPath={isTempView ? undefined : metadataByPath}
                selection={selection}
                onRowClick={onRowClick}
                onShowDetails={showDetails}
                onEditMetadata={!isTempView && onUpdateMetadata ? editMetadata : undefined}
                onSearchMetadata={!isTempView ? onSearchMetadata : undefined}
                onSyncBpm={!isTempView ? onSyncBpm : undefined}
                sourceId={viewSourceId}
                dir={viewDir}
                playlistFor={isTempView ? () => TEMP_PLAYLIST : undefined}
                headerActions={isTempView && tempFiles.length > 0 && temporalesProps?.onCleanupAll ? (
                  <button
                    type="button"
                    onClick={temporalesProps.onCleanupAll}
                    className="flex items-center gap-1.5 rounded-full border border-line px-3 py-1.5 text-xs text-muted hover:border-red-400/60 hover:text-red-300"
                  >
                    <Trash2 size={13} /> Limpiar todo
                  </button>
                ) : null}
                search={search}
                onSearchChange={setSearch}
                searchScope={isTempView ? null : searchScope}
                onSearchScopeChange={setSearchScope}
                searchingAll={searchingAll}
                sort={sort}
                onSortChange={setSort}
                onMoveRequest={requestMove}
                onDeleteRequest={requestDelete}
                onDeleteFolder={onDeleteFolder}
                onRenameFolder={onRenameFolder && ![ALL_KEY, ROOT_KEY, TEMP_KEY].includes(effectiveKey) ? onRenameFolder : undefined}
              />
            </div>
          )}
          </div>
        </div>
      )}

      {showInfo && createPortal(
        <div
          className="fixed inset-0 z-[250] flex items-end justify-center bg-[#000000]/70 backdrop-blur-sm sm:items-center sm:p-4"
          onClick={() => setDetailsOpen(false)}
        >
          <div
            id={DETAILS_DIALOG_ID}
            role="dialog"
            aria-modal="true"
            aria-label="Detalles de la canción"
            className={`flex max-h-[92vh] w-full flex-col overflow-hidden rounded-t-2xl shadow-[0_24px_64px_rgba(0,0,0,0.6)] sm:max-w-md sm:rounded-2xl ${selection.size > 1 ? '' : 'md:max-w-3xl'}`}
            onClick={(event) => event.stopPropagation()}
          >
            {infoPanel}
          </div>
        </div>,
        document.body,
      )}

      <PlaylistSelectModal
        open={Boolean(folderToMove)}
        playlists={folderToMove ? folderPaths.filter((path) => canMoveFolder(folderToMove, path)) : []}
        title="Mover carpeta"
        subtitle={folderToMove || ''}
        allowCreate
        allowEmpty={Boolean(folderToMove?.includes('/'))}
        emptyLabel="Sacar de su carpeta"
        onClose={() => setFolderToMove(null)}
        onSelect={(target) => {
          setFolderToMove(null)
          if (canMoveFolder(folderToMove, target || '')) moveFolder(folderToMove, target || '')
          else toast.error('No se puede mover una carpeta dentro de sí misma')
        }}
      />
      <PlaylistSelectModal
        open={Boolean(moveRequest)}
        playlists={moveCandidates}
        title={moveRequest?.dir === 'previews' ? 'Guardar en playlist' : 'Mover a playlist'}
        subtitle={movePaths?.length === 1 ? movePaths[0].split('/').pop() : `${movePaths?.length || 0} canciones`}
        allowCreate
        onClose={() => setMoveRequest(null)}
        onSelect={(playlist) => {
          const { dir, paths } = moveRequest || { dir: 'downloads', paths: [] }
          setMoveRequest(null)
          if (dir === 'previews' && !playlist) return
          onMoveFiles(paths.map((path) => ({ dir, path })), playlist || '')
          clearSelection()
        }}
      />
    </div>
  )
}
