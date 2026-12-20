import { ChevronRight, Clock3, Folder, FolderPlus, Inbox, Library, ListMusic, Pause, Pencil, Play, Plus, Trash2 } from 'lucide-react'
import { useRef, useState } from 'react'
import { FONT_MONO, getFolderStats, isLibraryFileDrag, isPlayableFile } from '../constants'
import { usePlayerState } from '../player/usePlayer'
import { useKeepScroll } from '../hooks/useKeepScroll'
import { ALL_KEY, ROOT_KEY, TEMP_KEY, dropTargetForKey, keyOfFile, nodeAt, playlistCoverCandidates, playlistOf, readDraggedFiles } from '../utils/libraryView'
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

function Thumb({ srcs, icon: Icon, accent }) {
  return (
    <FallbackImage
      srcs={srcs}
      className="h-10 w-10 shrink-0 rounded-md object-cover"
      fallback={(
        <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-line ${accent ? 'text-accent' : 'text-muted'}`} aria-hidden="true">
          <Icon size={18} strokeWidth={1.8} />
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
  newFolderName,
  onNewFolderNameChange,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
  tempCount = null, // null = sin playlist de temporales (vista de solo lectura)
  onCleanupTemp,
  sourceId,
}) {
  const player = usePlayerState()
  const [expanded, setExpanded] = useState(readExpanded)
  const [dragOverKey, setDragOverKey] = useState(null)
  const [creating, setCreating] = useState(false)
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
  const toggle = (key) => setExpandedPersist((set) => (set.has(key) ? (set.delete(key), set) : set.add(key)))

  const startCreate = (parent = '') => {
    onNewFolderNameChange(parent ? `${parent}/` : '')
    setCreating(true)
    if (parent) setExpandedPersist((set) => set.add(parent))
  }
  const submitCreate = () => {
    if (!newFolderName.trim()) return
    onCreateFolder()
    setCreating(false)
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
    return {
      onDragEnter: (event) => {
        if (!isLibraryFileDrag(event)) return
        event.preventDefault()
        setDragOverKey(key)
      },
      onDragOver: (event) => {
        if (!isLibraryFileDrag(event)) return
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

  const renderFolder = (path, depth) => {
    const node = nodeAt(tree, path)
    if (!node) return null
    const name = path.split('/').pop()
    const children = Object.keys(node.folders).sort((a, b) => a.localeCompare(b))
    const hasChildren = children.length > 0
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
      else if (first) player.actions.play(sourceId, playlistOf(first.path), first.path)
    }
    return (
      <li key={path}>
        <div
          {...dropProps(path)}
          className={itemClass(path)}
          style={depth ? { paddingLeft: `${0.375 + depth * 0.9}rem` } : undefined}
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
              <Thumb srcs={coverSrcs} icon={hasChildren ? Folder : ListMusic} accent />
              {first && (
                <button
                  type="button"
                  onClick={playFolder}
                  title={playingHere ? `Pausar ${name}` : `Reproducir ${name}`}
                  aria-label={playingHere ? `Pausar la playlist ${name}` : `Reproducir la playlist ${name}`}
                  className={`btn-icon absolute inset-0 flex items-center justify-center rounded-md !p-0 text-white transition-opacity bg-black/55 ${
                    playingHere ? 'opacity-100' : 'opacity-0 focus-visible:opacity-100 group-hover/item:opacity-100'
                  }`}
                >
                  {playingHere
                    ? <Pause size={18} fill="currentColor" strokeWidth={0} />
                    : <Play size={18} fill="currentColor" strokeWidth={0} className="translate-x-px" />}
                </button>
              )}
            </span>
            <button type="button" onClick={() => onSelect(path)} className="btn-icon flex min-w-0 flex-1 items-center gap-2.5 !p-0 text-left">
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
          {!readOnly && !editing && (
            <span className="hidden shrink-0 items-center group-focus-within/item:flex group-hover/item:flex">
              {onRenameFolder && (
                <button
                  type="button"
                  onClick={() => startRename(path)}
                  title={`Renombrar ${name}`}
                  aria-label={`Renombrar la playlist ${name}`}
                  className="btn-icon flex h-7 w-7 items-center justify-center rounded-md !p-0 text-muted hover:text-fg"
                >
                  <Pencil size={14} />
                </button>
              )}
              <button
                type="button"
                onClick={() => startCreate(path)}
                title={`Nueva playlist dentro de ${name}`}
                aria-label={`Nueva playlist dentro de ${name}`}
                className="btn-icon flex h-7 w-7 items-center justify-center rounded-md !p-0 text-muted hover:text-fg"
              >
                <Plus size={15} />
              </button>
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
            </span>
          )}
        </div>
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
      <div className="flex items-center justify-between gap-2 border-b border-line px-3 py-2.5">
        <span className="flex items-center gap-2 text-sm font-semibold text-fg">
          <Library size={17} className="text-muted" /> Tu biblioteca
        </span>
        {!readOnly && (
          <button
            type="button"
            onClick={() => (creating ? setCreating(false) : startCreate(''))}
            title="Nueva playlist"
            aria-label="Nueva playlist"
            className="btn-icon flex h-8 w-8 items-center justify-center rounded-full !p-0 text-muted transition-colors hover:bg-line hover:text-fg"
          >
            <FolderPlus size={17} />
          </button>
        )}
      </div>

      {creating && !readOnly && (
        <form
          onSubmit={(event) => {
            event.preventDefault()
            submitCreate()
          }}
          className="flex items-center gap-2 border-b border-line p-2.5"
        >
          <input
            autoFocus
            value={newFolderName}
            onChange={(event) => onNewFolderNameChange(event.target.value)}
            onKeyDown={(event) => event.key === 'Escape' && setCreating(false)}
            placeholder="Nombre de la playlist"
            aria-label="Nombre de la nueva playlist (usa / para anidar)"
            className="min-w-0 flex-1 rounded-md border border-line bg-sunken px-2.5 py-1.5 text-sm text-fg placeholder-dim outline-none focus:border-accent/70"
          />
          <button
            type="submit"
            disabled={!newFolderName.trim()}
            className="rounded-md bg-[#FFFFFF] px-3 py-1.5 text-xs font-medium text-surface disabled:opacity-50"
          >
            Crear
          </button>
        </form>
      )}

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
                  <span className="hidden shrink-0 items-center group-focus-within/item:flex group-hover/item:flex">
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
