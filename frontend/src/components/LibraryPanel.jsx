import { Clock3, DownloadCloud, FolderOpen, LoaderCircle, RefreshCw, Undo2 } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { apiUrl, requestJson } from '../api/client'
import { useConfirm } from './ConfirmDialog.jsx'
import LibrarySidebar from './LibrarySidebar'
import BpmScanButton from './BpmScanButton'
import MetadataFixButton from './MetadataFixButton'
import LibraryTrackInfo from './LibraryTrackInfo'
import LibraryTrackList from './LibraryTrackList'
import PlaylistSelectModal from './PlaylistSelectModal'
import TemporalesPanel from './TemporalesPanel'
import TransfersPanel from './TransfersPanel'
import { buildPlaylists } from '../player/buildPlaylists'
import { usePlayerState } from '../player/usePlayer'
import { FONT_MONO, buildFolderTree } from '../constants'
import { ALL_KEY, ROOT_KEY, childFolders, collectFiles, filesForKey, nodeAt } from '../utils/libraryView'

const VIEW_KEY = 'soulseek.library.view'
const MODE_KEY = 'soulseek.library.mode'
const SIDEBAR_W_KEY = 'soulseek.library.sidebarWidth'
const SIDEBAR_W_DEFAULT = 272
const SIDEBAR_W_MIN = 180
const SIDEBAR_W_MAX = 560
const INFO_W_KEY = 'soulseek.library.infoWidth'
const INFO_W_DEFAULT = 384
const INFO_W_MIN = 260
const INFO_W_MAX = 640

function readSidebarWidth() {
  try {
    const value = Number(window.localStorage.getItem(SIDEBAR_W_KEY))
    return Number.isFinite(value) ? Math.min(SIDEBAR_W_MAX, Math.max(SIDEBAR_W_MIN, value)) : SIDEBAR_W_DEFAULT
  } catch {
    return SIDEBAR_W_DEFAULT
  }
}

function readInfoWidth() {
  try {
    const value = Number(window.localStorage.getItem(INFO_W_KEY))
    return Number.isFinite(value) ? Math.min(INFO_W_MAX, Math.max(INFO_W_MIN, value)) : INFO_W_DEFAULT
  } catch {
    return INFO_W_DEFAULT
  }
}

// Modos de vista: solo playlists, toda la biblioteca o playlist + sus temas.
const LIBRARY_MODES = [
  { id: 'playlists', label: 'Playlists' },
  { id: 'library', label: 'Biblioteca' },
  { id: 'playlist', label: 'Playlist' },
]

function readView() {
  try {
    return window.localStorage.getItem(VIEW_KEY) || ALL_KEY
  } catch {
    return ALL_KEY
  }
}

function readMode() {
  try {
    const saved = window.localStorage.getItem(MODE_KEY)
    return LIBRARY_MODES.some((mode) => mode.id === saved) ? saved : 'playlist'
  } catch {
    return 'playlist'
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
  newLibraryFolderName,
  onNewFolderNameChange,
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
}) {
  const confirm = useConfirm()
  const [trayOpen, setTrayOpen] = useState(null) // 'temporales' | 'descargas' | null
  const trayRef = useRef(null)

  // Vista de otra carpeta: solo lectura, no toca la biblioteca principal ni la base de datos.
  const [rootDraft, setRootDraft] = useState('')
  const [rootPickerOpen, setRootPickerOpen] = useState(false)
  const [external, setExternal] = useState(null) // { root, files, folders, truncated }
  const [scanning, setScanning] = useState(false)
  const [scanError, setScanError] = useState('')

  // Navegación y selección
  const [viewKey, setViewKeyState] = useState(readView)
  const [mode, setModeState] = useState(readMode)
  const [search, setSearch] = useState('')
  const [selection, setSelection] = useState(() => new Set())
  const [anchorIndex, setAnchorIndex] = useState(null)
  const [activePath, setActivePath] = useState(null)
  const [movePaths, setMovePaths] = useState(null)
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

  const [infoWidth, setInfoWidth] = useState(readInfoWidth)
  const infoWidthRef = useRef(infoWidth)
  useEffect(() => {
    infoWidthRef.current = infoWidth
  }, [infoWidth])

  // Arrastre del borde izquierdo del panel de info: agrandar hacia la izquierda.
  const startInfoDrag = useCallback((event) => {
    event.preventDefault()
    const startX = event.clientX
    const startW = infoWidthRef.current
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'
    const onMove = (moveEvent) => {
      const next = Math.min(INFO_W_MAX, Math.max(INFO_W_MIN, startW + (startX - moveEvent.clientX)))
      infoWidthRef.current = next
      setInfoWidth(next)
    }
    const onUp = () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
      try {
        window.localStorage.setItem(INFO_W_KEY, String(infoWidthRef.current))
      } catch {
        // solo dura esta sesión
      }
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }, [])

  const setMode = useCallback((next) => {
    setModeState(next)
    try {
      window.localStorage.setItem(MODE_KEY, next)
    } catch {
      // solo dura esta sesión
    }
  }, [])

  // Cerrar la bandeja al hacer clic fuera o con Escape (no al arrastrar: debe seguir abierta).
  useEffect(() => {
    if (!trayOpen) return undefined
    const onPointerDown = (event) => {
      if (trayRef.current && !trayRef.current.contains(event.target)) setTrayOpen(null)
    }
    const onKey = (event) => {
      if (event.key === 'Escape') setTrayOpen(null)
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [trayOpen])

  const tempCount = temporalesProps?.previewFiles?.length || 0
  const transferCount = transfersProps?.activeTransfers?.length || 0

  const isExternal = Boolean(external)
  const sourceFiles = isExternal ? external.files : libraryFiles
  const sourceFolders = isExternal ? external.folders : libraryFolders
  const tree = useMemo(() => buildFolderTree(sourceFiles, sourceFolders), [sourceFiles, sourceFolders])

  // Si la playlist vista desaparece (borrada o movida), se vuelve a «Todas».
  // En modo «Biblioteca» siempre se muestran todas las canciones.
  const effectiveKey = mode === 'library'
    ? ALL_KEY
    : viewKey === ALL_KEY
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

  const normalizedSearch = search.trim().toLowerCase()
  const viewFiles = useMemo(() => {
    const files = filesForKey(tree, effectiveKey)
    if (!normalizedSearch) return files
    return files.filter((file) => {
      const metadata = metadataByPath?.[file.path] || {}
      return `${file.path} ${metadata.trackName || ''} ${metadata.artists || ''}`.toLowerCase().includes(normalizedSearch)
    })
  }, [tree, effectiveKey, normalizedSearch, metadataByPath])

  // Escape quita la selección.
  useEffect(() => {
    const onKey = (event) => {
      if (event.key === 'Escape' && !trayOpen) clearSelection()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [clearSelection, trayOpen])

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
    }
    setActivePath(file.path)
  }

  async function scanRoot(event) {
    event?.preventDefault()
    const root = rootDraft.trim()
    if (!root) return
    setScanning(true)
    setScanError('')
    try {
      const data = await requestJson('/api/library/external/scan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ root }),
      })
      setExternal({ root: data.root, files: data.files, folders: data.folders, truncated: data.truncated })
      setRootPickerOpen(false)
      openView(ALL_KEY)
    } catch (err) {
      setScanError(err.message)
    } finally {
      setScanning(false)
    }
  }

  function backToMainLibrary() {
    setExternal(null)
    setScanError('')
    openView(readView())
  }

  const externalRoot = isExternal ? external.root : ''
  const coverFor = useCallback((path) => (externalRoot
    ? apiUrl(`/api/library/external/cover?root=${encodeURIComponent(externalRoot)}&path=${encodeURIComponent(path)}`)
    : coverByPath?.[path] || ''), [externalRoot, coverByPath])
  const streamUrlFor = useCallback((path) => (externalRoot
    ? apiUrl(`/api/library/external/stream?root=${encodeURIComponent(externalRoot)}&path=${encodeURIComponent(path)}`)
    : storedFileStreamUrl('downloads', path)), [externalRoot, storedFileStreamUrl])

  // Playlists para el reproductor global (sin filtrar por la búsqueda).
  const player = usePlayerState()
  const playerActions = player.actions
  const sourceId = isExternal ? `external:${external.root}` : 'library'
  useEffect(() => {
    if (!isExternal) playerActions.registerMover(sourceId, onMoveFile)
  }, [playerActions, sourceId, isExternal, onMoveFile])

  const playerPlaylists = useMemo(() => buildPlaylists(tree, {
    streamUrlFor,
    coverUrlFor: coverFor,
    metadataFor: (path) => (externalRoot ? undefined : metadataByPath?.[path]),
  }), [tree, streamUrlFor, coverFor, externalRoot, metadataByPath])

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

  // Mover / borrar (una o varias)
  const folderPaths = useMemo(() => allFolderPaths(tree), [tree])
  const dropFiles = (files, target) => onMoveFiles(files, target)
  const requestMove = (paths) => setMovePaths(paths)
  const requestDelete = async (paths) => {
    const label = paths.length === 1 ? `¿Borrar ${paths[0]}?` : `¿Borrar ${paths.length} canciones?`
    if (!await confirm(label, { title: 'Borrar', confirmLabel: 'Borrar' })) return
    // Si se borra la canción que suena, encadena la siguiente de la cola
    // (saltando las que también se borran) para no quedarse en pausa.
    if (player.now?.sourceId === sourceId && paths.includes(player.now.path)) {
      const queue = player.queue || []
      const currentIndex = queue.findIndex((entry) => entry.path === player.now.path)
      const deleted = new Set(paths)
      const target = queue.slice(currentIndex + 1).find((entry) => !deleted.has(entry.path))
        || queue.slice(0, currentIndex).find((entry) => !deleted.has(entry.path))
      if (target) playerActions.play(sourceId, player.now.playlist, target.path)
      else playerActions.stop()
    }
    if (paths.length === 1) await onDeleteFile(paths[0], 'downloads')
    else await onDeleteFiles(paths)
    clearSelection()
    if (paths.includes(activePath)) setActivePath(null)
  }

  // Panel de detalles: la canción pulsada y, si no hay ninguna, la que suena.
  const allFiles = useMemo(() => collectFiles(tree), [tree])
  const clickedFile = activePath ? allFiles.find((file) => file.path === activePath) || null : null
  const playingFile = !isExternal && player.now?.sourceId === sourceId
    ? allFiles.find((file) => file.path === player.now.path) || null
    : null
  const activeFile = clickedFile || playingFile
  // El panel de detalles es un sidepanel permanente: si no hay canción
  // pulsada ni sonando, muestra la primera de la lista.
  const panelFile = activeFile || allFiles[0] || null
  const infoCardProps = panelFile && !isExternal ? {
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
  } : {}
  const infoPanel = (
    <LibraryTrackInfo
      file={panelFile}
      selectionCount={selection.size}
      coverUrl={panelFile ? coverFor(panelFile.path) : ''}
      metadata={panelFile ? metadataByPath?.[panelFile.path] || {} : {}}
      sourceId={sourceId}
      readOnly={isExternal}
      cardProps={infoCardProps}
      onOpenPlaylist={openView}
      onMoveRequest={() => requestMove(selection.size > 1 ? [...selection] : panelFile ? [panelFile.path] : [])}
      onDeleteRequest={() => requestDelete(selection.size > 1 ? [...selection] : panelFile ? [panelFile.path] : [])}
      onClearSelection={clearSelection}
      onClose={() => { setActivePath(null); clearSelection() }}
    />
  )

  const currentRoot = isExternal ? external.root : config.downloads_dir
  const moveCandidates = movePaths
    ? folderPaths.filter((path) => movePaths.some((file) => !file.startsWith(`${path}/`) || file.slice(path.length + 1).includes('/')))
    : []

  return (
    <div className="flex h-full min-h-0 w-full min-w-0 flex-1 flex-col gap-2">
      {/* Cabecera compacta */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface px-3 py-2">
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-fg">Biblioteca</h2>
          <p className="max-w-xl truncate text-xs text-muted" title={currentRoot} style={{ fontFamily: FONT_MONO }}>
            {currentRoot || 'sin configurar'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-lg border border-line bg-sunken p-1" role="group" aria-label="Vista de la biblioteca">
            {LIBRARY_MODES.map(({ id, label }) => (
              <button
                key={id}
                type="button"
                onClick={() => setMode(id)}
                aria-pressed={mode === id}
                className={`rounded-md px-3 py-1.5 text-sm transition-colors ${
                  mode === id ? 'bg-line font-medium text-fg' : 'text-muted hover:text-fg'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          {transfersProps && temporalesProps && (
            <div ref={trayRef} className="relative flex items-center gap-2">
              {[
                ['temporales', 'Temporales', Clock3, tempCount],
                ['descargas', 'Descargas', DownloadCloud, transferCount],
              ].map(([id, label, Icon, count]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setTrayOpen((current) => (current === id ? null : id))}
                  aria-expanded={trayOpen === id}
                  title={id === 'temporales' ? 'Archivos temporales para guardar en una playlist' : 'Descargas en curso y en cola'}
                  className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-sm transition-colors ${
                    trayOpen === id
                      ? '!border-accent/60 !bg-line text-fg'
                      : 'border-line text-muted hover:bg-line hover:text-fg'
                  }`}
                >
                  <Icon size={15} className={count > 0 ? 'text-accent' : ''} />
                  {label}
                  <span
                    className={`rounded-full border px-2 py-px text-xs ${count > 0 ? 'border-accent/50 text-accent' : 'border-line-strong text-dim'}`}
                    style={{ fontFamily: FONT_MONO }}
                  >
                    {count}
                  </span>
                </button>
              ))}
              {trayOpen && (
                <div
                  role="dialog"
                  aria-label={trayOpen === 'temporales' ? 'Temporales' : 'Descargas'}
                  className="absolute right-0 top-full z-30 mt-2 max-h-[min(70vh,640px)] w-[min(94vw,440px)] overflow-y-auto rounded-2xl border border-line bg-surface p-4 shadow-[0_18px_48px_rgba(0,0,0,0.55)]"
                >
                  <h3 className="mb-3 text-sm font-semibold text-fg">
                    {trayOpen === 'temporales' ? 'Temporales' : 'Descargas en curso y en cola'}
                  </h3>
                  {trayOpen === 'temporales'
                    ? <TemporalesPanel {...temporalesProps} embedded />
                    : <TransfersPanel {...transfersProps} embedded />}
                </div>
              )}
            </div>
          )}
          {isExternal ? (
            <button
              type="button"
              onClick={backToMainLibrary}
              className="flex items-center gap-2 rounded-lg bg-[#FFFFFF] px-3 py-2 text-sm font-medium text-surface transition-colors hover:bg-fg"
            >
              <Undo2 size={15} /> Volver a mi biblioteca
            </button>
          ) : (
            <>
              <MetadataFixButton onFinished={onRefresh} />
              <BpmScanButton onFinished={onRefresh} />
            </>
          )}
          {!isExternal && (
            <button
              type="button"
              onClick={() => setRootPickerOpen((open) => !open)}
              aria-expanded={rootPickerOpen}
              className="flex items-center gap-2 rounded-lg border border-line px-3 py-2 text-sm text-muted transition-colors hover:bg-line hover:text-fg"
            >
              <FolderOpen size={15} /> Ver otra carpeta…
            </button>
          )}
          <button
            type="button"
            onClick={isExternal ? scanRoot : onRefresh}
            title="Actualizar"
            aria-label="Actualizar biblioteca"
            className="flex h-9 w-9 items-center justify-center rounded-lg border border-line !p-0 text-muted transition-colors hover:bg-line hover:text-fg"
          >
            <RefreshCw size={15} />
          </button>
        </div>
      </div>

      {isExternal && (
        <p className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-400/40 bg-amber-400/10 px-3.5 py-2 text-sm text-amber-100">
          <FolderOpen size={15} className="shrink-0" />
          <span className="font-medium">Solo lectura</span>
          <span className="min-w-0 truncate text-amber-100/80" title={external.root}>· {external.root}</span>
          {external.truncated && <span className="text-amber-200">· se muestran los primeros 20 000 archivos</span>}
        </p>
      )}

      {rootPickerOpen && !isExternal && (
        <form onSubmit={scanRoot} className="rounded-xl border border-line bg-surface p-4">
          <label htmlFor="external-root" className="text-sm font-medium text-fg">Ruta de la carpeta</label>
          <p className="mt-0.5 text-xs text-muted">
            Pega la ruta completa (p. ej. <span style={{ fontFamily: FONT_MONO }}>D:\Música\DJ</span>). Se mostrará como solo lectura: puedes recorrerla y escuchar, pero no se cambia nada.
          </p>
          <div className="mt-3 flex flex-col gap-3 sm:flex-row">
            <input
              id="external-root"
              autoFocus
              value={rootDraft}
              onChange={(event) => setRootDraft(event.target.value)}
              placeholder="C:\ruta\a\mi\musica"
              className="min-w-0 flex-1 rounded-lg border border-line bg-sunken px-3.5 py-2.5 text-sm text-fg placeholder-dim outline-none focus:border-accent/70"
              style={{ fontFamily: FONT_MONO }}
            />
            <button
              type="submit"
              disabled={scanning || !rootDraft.trim()}
              className="flex items-center justify-center gap-2 rounded-lg bg-[#FFFFFF] px-5 py-2.5 text-sm font-medium text-surface transition-colors hover:bg-fg disabled:cursor-not-allowed disabled:opacity-50"
            >
              {scanning && <LoaderCircle size={15} className="animate-spin" />}
              {scanning ? 'Leyendo…' : 'Ver carpeta'}
            </button>
          </div>
          {scanError && <p className="mt-3 text-sm text-red-300">{scanError}</p>}
        </form>
      )}

      {!diagnostics && !isExternal ? (
        <p className="text-sm text-muted" style={{ fontFamily: FONT_MONO }}>cargando…</p>
      ) : (
        <div className="flex min-h-0 flex-1 gap-2">
          <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2 md:flex-row">
          {mode !== 'library' && (
            <div
              className="relative grid min-h-0 min-w-0 max-h-[45vh] md:max-h-none md:w-[var(--sbw)] md:shrink-0"
              style={{ '--sbw': `${sidebarWidth}px` }}
            >
              <LibrarySidebar
                tree={tree}
                selectedKey={effectiveKey}
                onSelect={openView}
                coverFor={coverFor}
                readOnly={isExternal}
                onDropFiles={dropFiles}
                newFolderName={newLibraryFolderName}
                onNewFolderNameChange={onNewFolderNameChange}
                onCreateFolder={onCreateFolder}
                onRenameFolder={onRenameFolder}
                onDeleteFolder={onDeleteFolder}
              />
              <div
                onMouseDown={startSidebarDrag}
                title="Arrastrar para ajustar el ancho"
                aria-hidden="true"
                className="absolute -right-1.5 top-0 hidden h-full w-3 cursor-col-resize md:block"
              />
            </div>
          )}
          {mode !== 'playlists' && (
            <div className="grid min-h-0 min-w-0 flex-1">
              <LibraryTrackList
                viewKey={effectiveKey}
                files={viewFiles}
                childKeys={childFolders(tree, effectiveKey)}
                onOpenChild={openView}
                coverFor={coverFor}
                metadataByPath={isExternal ? undefined : metadataByPath}
                selection={selection}
                onRowClick={onRowClick}
                sourceId={sourceId}
                readOnly={isExternal}
                search={search}
                onSearchChange={setSearch}
                onMoveRequest={requestMove}
                onDeleteRequest={requestDelete}
                onDeleteFolder={onDeleteFolder}
              />
            </div>
          )}
          </div>
          {/* Detalles de la canción: sidepanel permanente a la derecha.
              En pantallas pequeñas flota como overlay sobre la lista. */}
          {panelFile && (
            <aside
              className="relative flex shrink-0 flex-col p-1 max-md:fixed max-md:inset-y-0 max-md:right-0 max-md:z-40 max-md:bg-sunken max-md:p-3 max-md:shadow-2xl"
              style={{ width: `min(92vw, ${infoWidth}px)` }}
            >
              <div
                onMouseDown={startInfoDrag}
                title="Arrastrar para ajustar el ancho"
                aria-hidden="true"
                className="absolute -left-1.5 top-0 hidden h-full w-3 cursor-col-resize md:block"
              />
              {infoPanel}
            </aside>
          )}
        </div>
      )}

      <PlaylistSelectModal
        open={Boolean(movePaths)}
        playlists={moveCandidates}
        title="Mover a playlist"
        subtitle={movePaths?.length === 1 ? movePaths[0].split('/').pop() : `${movePaths?.length || 0} canciones`}
        onClose={() => setMovePaths(null)}
        onSelect={(playlist) => {
          const paths = movePaths || []
          setMovePaths(null)
          onMoveFiles(paths.map((path) => ({ dir: 'downloads', path })), playlist || '')
          clearSelection()
        }}
      />
    </div>
  )
}
