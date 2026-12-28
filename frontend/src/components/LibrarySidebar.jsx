import { Check, ChevronRight, Clock3, Folder, FolderInput, FolderPlus, Inbox, Library, ListMusic, Pause, Pencil, Play, Plus, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { FOLDER_DRAG_TYPE, FONT_MONO, getFolderStats, isLibraryFileDrag, isPlayableFile } from '../constants'
import { usePlayerState } from '../player/usePlayer'
import { FOLDER_MOVED_EVENT } from '../player/fileMoves'
import { useKeepScroll } from '../hooks/useKeepScroll'
import { ALL_KEY, ROOT_KEY, TEMP_KEY, canMoveFolder, dropTargetForKey, keyOfFile, nodeAt, playlistCoverCandidates, playlistOf, readDraggedFiles } from '../utils/libraryView'
import FallbackImage from './FallbackImage'

const EXPANDED_KEY = 'soulseek.library.expanded'

function readExpanded() {
  try {
    return new Set(JSON.parse(window.localStorage.getItem(EXPANDED_KEY) || '[]'))
  } catch {
    return new Set()
  }
}

/** Primera canción que sonaría al reproducir la carpeta (mismo orden que el reproductor). */
function firstPlayable(node) {
  if (!node) return null
  const own = node.files
    .filter(isPlayableFile)
    .sort((a, b) => (a.created ?? Number.MAX_SAFE_INTEGER) - (b.created ?? Number.MAX_SAFE_INTEGER) || a.name.localeCompare(b.name))[0]
  if (own) return own
  for (const name of Object.keys(node.folders).sort((a, b) => a.localeCompare(b))) {
    const found = firstPlayable(node.folders[name])
    if (found) return found
  }
  return null
}

function Thumb({ srcs, icon: Icon, accent, small = false }) {
  const size = small ? 'h-7 w-7' : 'h-10 w-10'
  return (
    <FallbackImage
      srcs={srcs}
      className={`${size} shrink-0 rounded-md object-cover`}
      fallback={(
        <span className={`flex ${size} shrink-0 items-center justify-center rounded-md bg-line ${accent ? 'text-accent' : 'text-muted'}`} aria-hidden="true">
          <Icon size={small ? 15 : 18} strokeWidth={1.8} />
        </span>
      )}
    />
  )
}

export default function LibrarySidebar({
  tree,
  selectedKey,
  onSelect,
  coverFor,
  readOnly = false,
  onDropFiles,
  onCreateFolder, // (ruta) => Promise<bool>
  onRenameFolder,
  onMoveFolder, // (ruta, carpeta destino; '' = fuera de cualquier carpeta)
  onMoveFolderRequest, // (ruta) => abre el selector de destino
  onDeleteFolder,
  tempCount = null, // null = sin playlist de temporales (vista de solo lectura)
  onCleanupTemp,
  sourceId,
}) {
  const player = usePlayerState()
  const [expanded, setExpanded] = useState(readExpanded)
  const [dragOverKey, setDragOverKey] = useState(null)
  // Carpeta que se arrastra: durante el arrastre el navegador no deja leer sus datos.
  const [draggedFolder, setDraggedFolder] = useState(null)
  const [creating, setCreating] = useState(null) // { parent: '' | ruta de la carpeta madre, name }
  const [editing, setEditing] = useState(null) // { path, value }
  const navRef = useRef(null)
  useKeepScroll(navRef)

  const setExpandedPersist = (updater) => {
    setExpanded((current) => {
      const next = updater(new Set(current))
      try {
        window.localStorage.setItem(EXPANDED_KEY, JSON.stringify([...next]))
      } catch {
        // la preferencia dura solo esta sesión
      }
      return next
    })
  }
  // Una carpeta movida o renombrada sigue abierta, y se ve dónde ha ido a parar.
  useEffect(() => {
    const follow = ({ detail: { from, to } }) => setExpandedPersist((set) => {
      const next = new Set([...set].map((key) => (key === from || key.startsWith(`${from}/`) ? to + key.slice(from.length) : key)))
      const parts = to.split('/').slice(0, -1)
      parts.forEach((_, index) => next.add(parts.slice(0, index + 1).join('/')))
      return next
    })
    window.addEventListener(FOLDER_MOVED_EVENT, follow)
    return () => window.removeEventListener(FOLDER_MOVED_EVENT, follow)
  }, [])
  const toggle = (key) => setExpandedPersist((set) => (set.has(key) ? (set.delete(key), set) : set.add(key)))

  const startCreate = (parent = '') => {
    setCreating({ parent, name: '' })
    if (parent) setExpandedPersist((set) => set.add(parent))
  }
  const submitCreate = async () => {
    const name = creating.name.trim()
    if (!name) return
    // Si falla se queda abierto, con el nombre escrito.
    if (await onCreateFolder(creating.parent ? `${creating.parent}/${name}` : name)) setCreating(null)
  }

  const startRename = (path) => setEditing({ path, value: path.split('/').pop() })
  const submitRename = () => {
    if (!editing) return
    const { path, value } = editing
    setEditing(null)
    const leaf = value.trim()
    if (!leaf || leaf === path.split('/').pop()) return
    const parent = path.split('/').slice(0, -1).join('/')
    onRenameFolder?.(path, parent ? `${parent}/${leaf}` : leaf)
  }

  const dropProps = (key) => {
    const target = dropTargetForKey(key)
    if (readOnly || target === null) return {}
    const accepts = (event) => (draggedFolder ? canMoveFolder(draggedFolder, target) : isLibraryFileDrag(event))
    return {
      onDragEnter: (event) => {
        if (!accepts(event)) return
        event.preventDefault()
        setDragOverKey(key)
      },
      onDragOver: (event) => {
        if (!accepts(event)) return
        event.preventDefault()
        event.dataTransfer.dropEffect = 'move'
        if (dragOverKey !== key) setDragOverKey(key)
      },
      onDragLeave: (event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setDragOverKey((current) => (current === key ? null : current))
      },
      onDrop: (event) => {
        event.preventDefault()
        setDragOverKey(null)
        if (draggedFolder) {
          setDraggedFolder(null)
          if (accepts(event)) onMoveFolder(draggedFolder, target)
          return
        }
        // Se ignoran las canciones de la biblioteca que ya están en esa playlist.
        const files = readDraggedFiles(event).filter((file) => file.dir !== 'downloads' || keyOfFile(file.path) !== key)
        if (files.length) onDropFiles(files, target)
      },
    }
  }

  const itemClass = (key) => {
    const active = selectedKey === key
    const dropping = dragOverKey === key
    return `group/item flex w-full min-w-0 items-center gap-2.5 rounded-lg px-1.5 py-1.5 text-left transition-colors ${
      dropping
        ? 'bg-accent/15 ring-2 ring-accent/60'
        : active
          ? 'bg-line'
          : 'hover:bg-surface-2'
    }`
  }

  const createForm = creating && (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        submitCreate()
      }}
      className="flex items-center gap-2 p-1.5"
    >
      <input
        autoFocus
        value={creating.name}
        onChange={(event) => setCreating((current) => ({ ...current, name: event.target.value }))}
        onKeyDown={(event) => event.key === 'Escape' && setCreating(null)}
        placeholder={creating.parent ? `Dentro de ${creating.parent.split('/').pop()}` : 'Nombre de la playlist o carpeta'}
        aria-label={creating.parent ? `Nombre de la nueva carpeta dentro de ${creating.parent}` : 'Nombre de la nueva playlist o carpeta'}
        className="min-w-0 flex-1 rounded-md border border-line bg-sunken px-2.5 py-1.5 text-sm text-fg placeholder-dim outline-none focus:border-accent/70"
      />
      <button
        type="submit"
        disabled={!creating.name.trim()}
        aria-label="Crear"
        title="Crear"
        className="btn-icon flex h-8 w-8 shrink-0 items-center justify-center rounded-md !p-0 text-accent hover:bg-line disabled:opacity-40"
      >
        <Check size={16} />
      </button>
    </form>
  )

  const renderFolder = (path, depth) => {
    const node = nodeAt(tree, path)
    if (!node) return null
    const name = path.split('/').pop()
    const children = Object.keys(node.folders).sort((a, b) => a.localeCompare(b))
    const hasChildren = children.length > 0
    const indent = `${0.375 + depth * 0.7}rem`
    const isOpen = expanded.has(path)
    const stats = getFolderStats(node)
    const coverSrcs = playlistCoverCandidates(node, coverFor)
    const isEmpty = !hasChildren && node.files.length === 0
    const first = sourceId ? firstPlayable(node) : null
    const nowPlaylist = player.now?.sourceId === sourceId ? player.now?.playlist : null
    const isCurrent = Boolean(nowPlaylist) && (nowPlaylist === path || nowPlaylist.startsWith(`${path}/`))
    const playingHere = isCurrent && player.playing
    const playFolder = () => {
      if (isCurrent) player.actions.toggle()
      else if (first) player.actions.playPlaylist(sourceId, playlistOf(first.path))
    }
    return (
      <li key={path}>
        <div
          {...dropProps(path)}
          draggable={Boolean(onMoveFolder) && !readOnly && !editing}
          onDragStart={(event) => {
            event.dataTransfer.effectAllowed = 'move'
            event.dataTransfer.setData(FOLDER_DRAG_TYPE, path)
            setDraggedFolder(path)
          }}
          onDragEnd={() => {
            setDraggedFolder(null)
            setDragOverKey(null)
          }}
          className={`${itemClass(path)} ${draggedFolder === path ? 'opacity-50' : ''}`}
          style={{ paddingLeft: indent }}
        >
          {editing?.path === path ? (
            <input
              autoFocus
              value={editing.value}
              onChange={(event) => setEditing((current) => ({ ...current, value: event.target.value }))}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  submitRename()
                } else if (event.key === 'Escape') {
                  setEditing(null)
                }
              }}
              onBlur={submitRename}
              aria-label={`Nuevo nombre de ${name}`}
              className="min-w-0 flex-1 rounded-md border border-line bg-sunken px-2 py-1 text-sm text-fg outline-none focus:border-accent/70"
            />
          ) : (
            <>
            <span className="relative shrink-0">
              <Thumb srcs={coverSrcs} icon={hasChildren ? Folder : ListMusic} accent small={depth > 0} />
              {first && (
                <button
                  type="button"
                  onClick={playFolder}
                  title={playingHere ? `Pausar ${name}` : `Reproducir ${name}`}
                  aria-label={playingHere ? `Pausar la playlist ${name}` : `Reproducir la playlist ${name}`}
                  className={`btn-icon absolute inset-0 flex items-center justify-center rounded-md !p-0 text-white transition-opacity bg-black/55 ${
                    playingHere ? 'opacity-100' : 'opacity-100'
                  }`}
                >
                  {playingHere
                    ? <Pause size={depth ? 14 : 18} fill="currentColor" strokeWidth={0} />
                    : <Play size={depth ? 14 : 18} fill="currentColor" strokeWidth={0} className="translate-x-px" />}
                </button>
              )}
            </span>
            <button type="button" onClick={() => {
                onSelect(path)
                if (hasChildren) setExpandedPersist((set) => set.add(path))
              }}
              className="btn-icon flex min-w-0 flex-1 items-center gap-2.5 !p-0 text-left">
              <span className="min-w-0 flex-1">
                <span className={`block truncate text-sm ${selectedKey === path ? 'font-semibold text-accent' : 'text-fg'}`} title={path}>{name}</span>
                <span className="block truncate text-[11px] text-muted" style={{ fontFamily: FONT_MONO }}>
                  {hasChildren ? 'Carpeta' : 'Playlist'} · {stats.files}
                </span>
              </span>
            </button>
            </>
          )}
          {hasChildren && (
            <button
              type="button"
              onClick={() => toggle(path)}
              aria-label={isOpen ? `Contraer ${name}` : `Expandir ${name}`}
              className="btn-icon flex h-7 w-6 shrink-0 items-center justify-center !p-0 text-muted hover:text-fg"
            >
              <ChevronRight size={15} className={`transition-transform ${isOpen ? 'rotate-90' : ''}`} />
            </button>
          )}
        </div>
        {/* Acciones de la carpeta abierta: debajo, para no robarle sitio al nombre. */}
        {selectedKey === path && !readOnly && !editing && (
          <div className="flex items-center justify-end gap-1 py-1">
            {onCreateFolder && (
              <button
                type="button"
                onClick={() => startCreate(path)}
                title={`Nueva carpeta dentro de ${name}`}
                aria-label={`Nueva carpeta dentro de ${name}`}
                className="btn-icon flex h-7 items-center gap-1.5 rounded-md !px-1.5 !py-0 text-xs text-muted hover:text-fg"
              >
                <FolderPlus size={14} /> Nueva
              </button>
            )}
            {onMoveFolderRequest && (
              <button
                type="button"
                onClick={() => onMoveFolderRequest(path)}
                title={`Mover ${name} a otra carpeta o sacarla de la suya`}
                aria-label={`Mover la carpeta ${name}`}
                className="btn-icon flex h-7 w-7 items-center justify-center rounded-md !p-0 text-muted hover:text-fg"
              >
                <FolderInput size={14} />
              </button>
            )}
            {onDeleteFolder && (
              <button
                type="button"
                onClick={() => onDeleteFolder(path, !isEmpty)}
                title={isEmpty ? 'Eliminar playlist vacía' : 'Eliminar playlist y todo su contenido'}
                aria-label={`Eliminar la playlist ${name}`}
                className="btn-icon flex h-7 w-7 items-center justify-center rounded-md !p-0 text-muted hover:text-red-300"
              >
                <Trash2 size={14} />
              </button>
            )}
          </div>
        )}
        {creating?.parent === path && (
          createForm
        )}
        {hasChildren && isOpen && (
          <ul className="mt-0.5 space-y-0.5">
            {children.map((child) => renderFolder(`${path}/${child}`, depth + 1))}
          </ul>
        )}
      </li>
    )
  }

  const topFolders = Object.keys(tree.folders).sort((a, b) => a.localeCompare(b))
  const totalFiles = getFolderStats(tree).files

  return (
    <aside className="flex min-h-0 flex-col overflow-hidden rounded-xl border border-line bg-surface">
      {/* Soltar aquí deja la carpeta o las canciones fuera de cualquier carpeta. */}
      <div
        {...dropProps(ROOT_KEY)}
        className={`flex items-center justify-between gap-2 border-b border-line px-3 py-2.5 transition-colors ${
          dragOverKey === ROOT_KEY ? 'bg-accent/15 ring-2 ring-inset ring-accent/60' : draggedFolder?.includes('/') ? 'bg-accent/5' : ''
        }`}
      >
        <span className="flex items-center gap-2 text-sm font-semibold text-fg">
          <Library size={17} className="shrink-0 text-muted" /> {draggedFolder?.includes('/') ? 'Sacar aquí' : 'Tu biblioteca'}
        </span>
        {!readOnly && (
          <button
            type="button"
            onClick={() => (creating?.parent === '' ? setCreating(null) : startCreate(''))}
            title="Nueva playlist"
            aria-label="Nueva playlist"
            className="btn-icon flex h-8 w-8 items-center justify-center rounded-full !p-0 text-muted transition-colors hover:bg-line hover:text-fg"
          >
            <FolderPlus size={17} />
          </button>
        )}
      </div>

      {creating?.parent === '' && !readOnly && <div className="border-b border-line px-1">{createForm}</div>}

      <nav ref={navRef} className="min-h-0 flex-1 overflow-y-auto p-1.5" aria-label="Playlists y carpetas">
        <ul className="space-y-0.5">
          <li>
            <div className={itemClass(ALL_KEY)}>
              <button type="button" onClick={() => onSelect(ALL_KEY)} className="btn-icon flex min-w-0 flex-1 items-center gap-2.5 !p-0 text-left">
                <Thumb icon={Library} />
                <span className="min-w-0 flex-1">
                  <span className={`block truncate text-sm ${selectedKey === ALL_KEY ? 'font-semibold text-accent' : 'text-fg'}`}>Todas las canciones</span>
                  <span className="block text-[11px] text-muted" style={{ fontFamily: FONT_MONO }}>{totalFiles}</span>
                </span>
              </button>
            </div>
          </li>
          {tempCount !== null && (
            <li>
              <div className={itemClass(TEMP_KEY)}>
                <button type="button" onClick={() => onSelect(TEMP_KEY)} className="btn-icon flex min-w-0 flex-1 items-center gap-2.5 !p-0 text-left">
                  <Thumb icon={Clock3} accent={tempCount > 0} />
                  <span className="min-w-0 flex-1">
                    <span className={`block truncate text-sm ${selectedKey === TEMP_KEY ? 'font-semibold text-accent' : 'text-fg'}`}>Temporales</span>
                    <span className="block text-[11px] text-muted" style={{ fontFamily: FONT_MONO }}>Sin guardar · {tempCount}</span>
                  </span>
                </button>
                {tempCount > 0 && onCleanupTemp && (
                  <span className="flex shrink-0 items-center">
                    <button
                      type="button"
                      onClick={onCleanupTemp}
                      title="Borrar todos los temporales"
                      aria-label="Borrar todos los temporales"
                      className="btn-icon flex h-7 w-7 items-center justify-center rounded-md !p-0 text-muted hover:text-red-300"
                    >
                      <Trash2 size={14} />
                    </button>
                  </span>
                )}
              </div>
            </li>
          )}
          {tree.files.length > 0 && (
            <li>
              <div {...dropProps(ROOT_KEY)} className={itemClass(ROOT_KEY)}>
                <button type="button" onClick={() => onSelect(ROOT_KEY)} className="btn-icon flex min-w-0 flex-1 items-center gap-2.5 !p-0 text-left">
                  <Thumb icon={Inbox} />
                  <span className="min-w-0 flex-1">
                    <span className={`block truncate text-sm ${selectedKey === ROOT_KEY ? 'font-semibold text-accent' : 'text-fg'}`}>Sin playlist</span>
                    <span className="block text-[11px] text-muted" style={{ fontFamily: FONT_MONO }}>Sueltas · {tree.files.length}</span>
                  </span>
                </button>
              </div>
            </li>
          )}
        </ul>
        {topFolders.length > 0 && <div className="mx-2 my-2 border-t border-line" />}
        <ul className="space-y-0.5">{topFolders.map((name) => renderFolder(name, 0))}</ul>
        {topFolders.length === 0 && !readOnly && (
          <p className="px-3 py-4 text-xs leading-relaxed text-muted">
            Aún no hay playlists. Crea una con <FolderPlus size={12} className="inline" /> y arrastra canciones encima.
          </p>
        )}
      </nav>
    </aside>
  )
}
