import { ChevronRight, Folder, FolderPlus, Inbox, Library, ListMusic, Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { FONT_MONO, getFolderStats, isLibraryFileDrag } from '../constants'
import { ALL_KEY, ROOT_KEY, collectFiles, dropTargetForKey, keyOfFile, nodeAt, readDraggedFiles } from '../utils/libraryView'

const EXPANDED_KEY = 'soulseek.library.expanded'

function readExpanded() {
  try {
    return new Set(JSON.parse(window.localStorage.getItem(EXPANDED_KEY) || '[]'))
  } catch {
    return new Set()
  }
}

function Thumb({ src, icon: Icon, accent }) {
  const [failed, setFailed] = useState(false)
  if (src && !failed) {
    return <img src={src} alt="" loading="lazy" draggable={false} onError={() => setFailed(true)} className="h-10 w-10 shrink-0 rounded-md object-cover" />
  }
  return (
    <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-[#2C303D] ${accent ? 'text-[#7FD8CC]' : 'text-[#8D93A6]'}`} aria-hidden="true">
      <Icon size={18} strokeWidth={1.8} />
    </span>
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
  onDeleteFolder,
}) {
  const [expanded, setExpanded] = useState(readExpanded)
  const [dragOverKey, setDragOverKey] = useState(null)
  const [creating, setCreating] = useState(false)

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
    return `group/item flex w-full min-w-0 items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition-colors ${
      dropping
        ? 'bg-[#7FD8CC]/15 ring-2 ring-[#7FD8CC]/60'
        : active
          ? 'bg-[#2C303D]'
          : 'hover:bg-[#1E212D]'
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
    const firstFile = collectFiles(node).find((file) => coverFor(file.path))
    const isEmpty = !hasChildren && node.files.length === 0
    return (
      <li key={path}>
        <div
          {...dropProps(path)}
          className={itemClass(path)}
          style={{ paddingLeft: `${0.5 + depth * 0.9}rem` }}
        >
          <button
            type="button"
            onClick={() => hasChildren && toggle(path)}
            aria-label={hasChildren ? (isOpen ? `Contraer ${name}` : `Expandir ${name}`) : undefined}
            tabIndex={hasChildren ? 0 : -1}
            className={`btn-icon flex h-6 w-5 shrink-0 items-center justify-center !p-0 text-[#8D93A6] ${hasChildren ? 'hover:text-[#E9EAF0]' : 'invisible'}`}
          >
            <ChevronRight size={15} className={`transition-transform ${isOpen ? 'rotate-90' : ''}`} />
          </button>
          <button type="button" onClick={() => onSelect(path)} className="btn-icon flex min-w-0 flex-1 items-center gap-2.5 !p-0 text-left">
            <Thumb src={firstFile ? coverFor(firstFile.path) : ''} icon={hasChildren ? Folder : ListMusic} accent />
            <span className="min-w-0 flex-1">
              <span className={`block truncate text-sm ${selectedKey === path ? 'font-semibold text-[#7FD8CC]' : 'text-[#E9EAF0]'}`} title={path}>{name}</span>
              <span className="block truncate text-[11px] text-[#8D93A6]" style={{ fontFamily: FONT_MONO }}>
                {hasChildren ? 'Carpeta' : 'Playlist'} · {stats.files}
              </span>
            </span>
          </button>
          {!readOnly && (
            <span className="hidden shrink-0 items-center group-focus-within/item:flex group-hover/item:flex">
              <button
                type="button"
                onClick={() => startCreate(path)}
                title={`Nueva playlist dentro de ${name}`}
                aria-label={`Nueva playlist dentro de ${name}`}
                className="btn-icon flex h-7 w-7 items-center justify-center rounded-md !p-0 text-[#8D93A6] hover:text-[#E9EAF0]"
              >
                <Plus size={15} />
              </button>
              {isEmpty && onDeleteFolder && (
                <button
                  type="button"
                  onClick={() => onDeleteFolder(path)}
                  title="Eliminar playlist vacía"
                  aria-label={`Eliminar la playlist vacía ${name}`}
                  className="btn-icon flex h-7 w-7 items-center justify-center rounded-md !p-0 text-[#8D93A6] hover:text-red-300"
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
    <aside className="flex min-h-0 flex-col overflow-hidden rounded-xl border border-[#2C303D] bg-[#161822]">
      <div className="flex items-center justify-between gap-2 border-b border-[#2C303D] px-3 py-2.5">
        <span className="flex items-center gap-2 text-sm font-semibold text-[#E9EAF0]">
          <Library size={17} className="text-[#8D93A6]" /> Tu biblioteca
        </span>
        {!readOnly && (
          <button
            type="button"
            onClick={() => (creating ? setCreating(false) : startCreate(''))}
            title="Nueva playlist"
            aria-label="Nueva playlist"
            className="btn-icon flex h-8 w-8 items-center justify-center rounded-full !p-0 text-[#8D93A6] transition-colors hover:bg-[#2C303D] hover:text-[#E9EAF0]"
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
          className="flex items-center gap-2 border-b border-[#2C303D] p-2.5"
        >
          <input
            autoFocus
            value={newFolderName}
            onChange={(event) => onNewFolderNameChange(event.target.value)}
            onKeyDown={(event) => event.key === 'Escape' && setCreating(false)}
            placeholder="Nombre de la playlist"
            aria-label="Nombre de la nueva playlist (usa / para anidar)"
            className="min-w-0 flex-1 rounded-md border border-[#2C303D] bg-[#0F1117] px-2.5 py-1.5 text-sm text-[#E9EAF0] placeholder-[#565C6E] outline-none focus:border-[#7FD8CC]/70"
          />
          <button
            type="submit"
            disabled={!newFolderName.trim()}
            className="rounded-md bg-[#FFFFFF] px-3 py-1.5 text-xs font-medium text-[#161822] disabled:opacity-50"
          >
            Crear
          </button>
        </form>
      )}

      <nav className="min-h-0 flex-1 overflow-y-auto p-2" aria-label="Playlists y carpetas">
        <ul className="space-y-0.5">
          <li>
            <div className={itemClass(ALL_KEY)}>
              <span className="w-5 shrink-0" />
              <button type="button" onClick={() => onSelect(ALL_KEY)} className="btn-icon flex min-w-0 flex-1 items-center gap-2.5 !p-0 text-left">
                <Thumb icon={Library} />
                <span className="min-w-0 flex-1">
                  <span className={`block truncate text-sm ${selectedKey === ALL_KEY ? 'font-semibold text-[#7FD8CC]' : 'text-[#E9EAF0]'}`}>Todas las canciones</span>
                  <span className="block text-[11px] text-[#8D93A6]" style={{ fontFamily: FONT_MONO }}>{totalFiles}</span>
                </span>
              </button>
            </div>
          </li>
          {tree.files.length > 0 && (
            <li>
              <div {...dropProps(ROOT_KEY)} className={itemClass(ROOT_KEY)}>
                <span className="w-5 shrink-0" />
                <button type="button" onClick={() => onSelect(ROOT_KEY)} className="btn-icon flex min-w-0 flex-1 items-center gap-2.5 !p-0 text-left">
                  <Thumb icon={Inbox} />
                  <span className="min-w-0 flex-1">
                    <span className={`block truncate text-sm ${selectedKey === ROOT_KEY ? 'font-semibold text-[#7FD8CC]' : 'text-[#E9EAF0]'}`}>Sin playlist</span>
                    <span className="block text-[11px] text-[#8D93A6]" style={{ fontFamily: FONT_MONO }}>Sueltas · {tree.files.length}</span>
                  </span>
                </button>
              </div>
            </li>
          )}
        </ul>
        {topFolders.length > 0 && <div className="mx-2 my-2 border-t border-[#2C303D]" />}
        <ul className="space-y-0.5">{topFolders.map((name) => renderFolder(name, 0))}</ul>
        {topFolders.length === 0 && !readOnly && (
          <p className="px-3 py-4 text-xs leading-relaxed text-[#8D93A6]">
            Aún no hay playlists. Crea una con <FolderPlus size={12} className="inline" /> y arrastra canciones encima.
          </p>
        )}
      </nav>
    </aside>
  )
}
