import { Clock3, DownloadCloud, FolderOpen, LoaderCircle, RefreshCw, Undo2 } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { apiUrl, requestJson } from '../api/client'
import { useConfirm } from './ConfirmDialog.jsx'
import LibrarySidebar from './LibrarySidebar'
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
const WIDE_QUERY = '(min-width: 1280px)'
const MEDIUM_QUERY = '(min-width: 768px)'

function readView() {
  try {
    return window.localStorage.getItem(VIEW_KEY) || ALL_KEY
  } catch {
    return ALL_KEY
  }
}

function useMediaQuery(query) {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches)
  useEffect(() => {
    const media = window.matchMedia(query)
    const onChange = () => setMatches(media.matches)
    media.addEventListener('change', onChange)
    return () => media.removeEventListener('change', onChange)
  }, [query])
  return matches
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
  const [search, setSearch] = useState('')
  const [selection, setSelection] = useState(() => new Set())
  const [anchorIndex, setAnchorIndex] = useState(null)
  const [activePath, setActivePath] = useState(null)
  const [infoOpen, setInfoOpen] = useState(false)
  const [movePaths, setMovePaths] = useState(null)
  const isWide = useMediaQuery(WIDE_QUERY)
  const isMedium = useMediaQuery(MEDIUM_QUERY)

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
  const effectiveKey = viewKey === ALL_KEY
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
      if (!isWide) setInfoOpen(true)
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
    if (player.now?.sourceId === sourceId && paths.includes(player.now.path)) playerActions.stop()
    if (paths.length === 1) await onDeleteFile(paths[0], 'downloads')
    else await onDeleteFiles(paths)
    clearSelection()
    if (paths.includes(activePath)) setActivePath(null)
  }

  // Panel derecho: la última canción tocada (si sigue existiendo).
  const allFiles = useMemo(() => collectFiles(tree), [tree])
  const activeFile = activePath ? allFiles.find((file) => file.path === activePath) || null : null
  const infoCardProps = activeFile && !isExternal ? {
    streamUrl: streamUrlFor(activeFile.path),
    coverSourceUrl: coverSourceByPath?.[activeFile.path] || '',
    onRevealFile,
    bpm: bpmByPath?.[activeFile.path] || null,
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
      file={activeFile}
      selectionCount={selection.size}
      coverUrl={activeFile ? coverFor(activeFile.path) : ''}
      metadata={activeFile ? metadataByPath?.[activeFile.path] || {} : {}}
      sourceId={sourceId}
      readOnly={isExternal}
      cardProps={infoCardProps}
      onOpenPlaylist={openView}
      onMoveRequest={() => requestMove(selection.size > 1 ? [...selection] : activeFile ? [activeFile.path] : [])}
      onDeleteRequest={() => requestDelete(selection.size > 1 ? [...selection] : activeFile ? [activeFile.path] : [])}
      onClearSelection={clearSelection}
      onClose={isWide ? undefined : () => setInfoOpen(false)}
    />
  )

  // Alto: las tres columnas ocupan la pantalla hasta la barra del reproductor.
  const gridRef = useRef(null)
  const [gridHeight, setGridHeight] = useState(null)
  const playerReserve = player.now ? 120 : 24
  const hasGrid = Boolean(diagnostics) || isExternal // el grid aparece al cargar la biblioteca
  useLayoutEffect(() => {
    const measure = () => {
      if (!gridRef.current) return
      const top = gridRef.current.getBoundingClientRect().top + window.scrollY
      setGridHeight(Math.max(480, window.innerHeight - top - playerReserve))
    }
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [playerReserve, isExternal, rootPickerOpen, scanError, hasGrid])

  const currentRoot = isExternal ? external.root : config.downloads_dir
  const moveCandidates = movePaths
    ? folderPaths.filter((path) => movePaths.some((file) => !file.startsWith(`${path}/`) || file.slice(path.length + 1).includes('/')))
    : []

  return (
    <div className="flex w-full min-w-0 flex-col gap-3">
      {/* Cabecera compacta */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#2C303D] bg-[#161822] px-4 py-3">
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-[#E9EAF0]">Biblioteca</h2>
          <p className="max-w-xl truncate text-xs text-[#8D93A6]" title={currentRoot} style={{ fontFamily: FONT_MONO }}>
            {currentRoot || 'sin configurar'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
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
                      ? '!border-[#7FD8CC]/60 !bg-[#2C303D] text-[#E9EAF0]'
                      : 'border-[#2C303D] text-[#8D93A6] hover:bg-[#2C303D] hover:text-[#E9EAF0]'
                  }`}
                >
                  <Icon size={15} className={count > 0 ? 'text-[#7FD8CC]' : ''} />
                  {label}
                  <span
                    className={`rounded-full border px-2 py-px text-xs ${count > 0 ? 'border-[#7FD8CC]/50 text-[#7FD8CC]' : 'border-[#3A3F4E] text-[#565C6E]'}`}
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
                  className="absolute right-0 top-full z-30 mt-2 max-h-[min(70vh,640px)] w-[min(94vw,440px)] overflow-y-auto rounded-2xl border border-[#343949] bg-[#161822] p-4 shadow-[0_18px_48px_rgba(0,0,0,0.55)]"
                >
                  <h3 className="mb-3 text-sm font-semibold text-[#E9EAF0]">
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
              className="flex items-center gap-2 rounded-lg bg-[#FFFFFF] px-3 py-2 text-sm font-medium text-[#161822] transition-colors hover:bg-[#E9EAF0]"
            >
              <Undo2 size={15} /> Volver a mi biblioteca
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setRootPickerOpen((open) => !open)}
              aria-expanded={rootPickerOpen}
              className="flex items-center gap-2 rounded-lg border border-[#2C303D] px-3 py-2 text-sm text-[#8D93A6] transition-colors hover:bg-[#2C303D] hover:text-[#E9EAF0]"
            >
              <FolderOpen size={15} /> Ver otra carpeta…
            </button>
          )}
          <button
            type="button"
            onClick={isExternal ? scanRoot : onRefresh}
            title="Actualizar"
            aria-label="Actualizar biblioteca"
            className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#2C303D] !p-0 text-[#8D93A6] transition-colors hover:bg-[#2C303D] hover:text-[#E9EAF0]"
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
        <form onSubmit={scanRoot} className="rounded-xl border border-[#2C303D] bg-[#161822] p-4">
          <label htmlFor="external-root" className="text-sm font-medium text-[#E9EAF0]">Ruta de la carpeta</label>
          <p className="mt-0.5 text-xs text-[#8D93A6]">
            Pega la ruta completa (p. ej. <span style={{ fontFamily: FONT_MONO }}>D:\Música\DJ</span>). Se mostrará como solo lectura: puedes recorrerla y escuchar, pero no se cambia nada.
          </p>
          <div className="mt-3 flex flex-col gap-3 sm:flex-row">
            <input
              id="external-root"
              autoFocus
              value={rootDraft}
              onChange={(event) => setRootDraft(event.target.value)}
              placeholder="C:\ruta\a\mi\musica"
              className="min-w-0 flex-1 rounded-lg border border-[#2C303D] bg-[#0F1117] px-3.5 py-2.5 text-sm text-[#E9EAF0] placeholder-[#565C6E] outline-none focus:border-[#7FD8CC]/70"
              style={{ fontFamily: FONT_MONO }}
            />
            <button
              type="submit"
              disabled={scanning || !rootDraft.trim()}
              className="flex items-center justify-center gap-2 rounded-lg bg-[#FFFFFF] px-5 py-2.5 text-sm font-medium text-[#161822] transition-colors hover:bg-[#E9EAF0] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {scanning && <LoaderCircle size={15} className="animate-spin" />}
              {scanning ? 'Leyendo…' : 'Ver carpeta'}
            </button>
          </div>
          {scanError && <p className="mt-3 text-sm text-red-300">{scanError}</p>}
        </form>
      )}

      {!diagnostics && !isExternal ? (
        <p className="text-sm text-[#8D93A6]" style={{ fontFamily: FONT_MONO }}>cargando…</p>
      ) : (
        <div
          ref={gridRef}
          style={gridHeight && isMedium ? { height: gridHeight } : undefined}
          className="grid grid-cols-1 gap-3 md:min-h-[30rem] [&>aside:first-child]:max-h-72 md:[&>aside:first-child]:max-h-none md:grid-cols-[15rem_minmax(0,1fr)] xl:grid-cols-[16.5rem_minmax(0,1fr)_21rem]"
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
            onDeleteFolder={onDeleteFolder}
          />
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
          {isWide && infoPanel}
        </div>
      )}

      {/* Pantallas estrechas: los detalles se abren como panel lateral. */}
      {!isWide && infoOpen && (activeFile || selection.size > 1) && (
        <div className="fixed inset-0 z-40 flex justify-end bg-[#0B0D13]/60" onClick={() => setInfoOpen(false)}>
          <div className="flex h-full w-[min(92vw,24rem)] flex-col p-3" onClick={(event) => event.stopPropagation()}>
            {infoPanel}
          </div>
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
