import { useState } from 'react'
import { Bookmark, Check, Cloud, FolderOpen, Pencil, Trash2, X, Youtube } from 'lucide-react'
import FolderView from './FolderView'
import { FONT_MONO } from '../constants'
import { removeFolder, renameFolder, saveFolder, useSavedFolders } from '../hooks/useSavedFolders'
import { usePreview } from '../hooks/usePreview'

const NO_TRACKS = []

// Sección «Carpetas»: carpetas guardadas de Soulseek, YouTube y SoundCloud.
// El panel queda montado aunque cambies de sección: las descargas siguen.
export default function SavedFoldersPanel({ localPlaylists = [], onSearchSoulseek, onSearchExternal, fetchDiagnostics, storedFileStreamUrl, libraryNames }) {
  const { folders, loaded } = useSavedFolders()
  const downloads = usePreview({
    tracks: NO_TRACKS,
    outputFolderName: '',
    playlistKey: '',
    fetchDiagnostics: fetchDiagnostics || (() => {}),
  })
  const [filter, setFilter] = useState('')
  const [viewFolder, setViewFolder] = useState(null) // { source, username, directory, query, name }
  const [editing, setEditing] = useState(null)

  const query = filter.trim().toLowerCase()
  const visible = query
    ? folders.filter((folder) => [folder.name, folder.username, folder.directory, folder.query].some((text) => String(text || '').toLowerCase().includes(query)))
    : folders

  const commitRename = () => {
    if (editing) renameFolder(editing, editing.name)
    setEditing(null)
  }

  // Si hay una carpeta seleccionada, mostrar la vista navegable
  if (viewFolder) {
    return (
      <FolderView
        source={viewFolder.source}
        username={viewFolder.username}
        directory={viewFolder.directory}
        query={viewFolder.query}
        folderName={viewFolder.name}
        localPlaylists={localPlaylists}
        downloads={downloads}
        storedFileStreamUrl={storedFileStreamUrl}
        libraryNames={libraryNames}
        onBack={() => setViewFolder(null)}
        onSearchSoulseek={onSearchSoulseek || (() => {})}
        onSearchExternal={onSearchExternal || (() => {})}
      />
    )
  }

  const sourceIcon = (source) => {
    if (source === 'youtube') return <Youtube size={16} className="text-accent" />
    if (source === 'soundcloud') return <Cloud size={16} className="text-accent" />
    return <FolderOpen size={16} className="text-accent" />
  }

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div>
        <h2 className="text-xl font-semibold text-fg">Carpetas guardadas</h2>
        <p className="mt-1 text-sm leading-relaxed text-muted">
          Carpetas de Soulseek, YouTube y SoundCloud. Guárdalas desde los resultados de búsqueda.
        </p>
      </div>

      <div className="flex flex-col gap-2 sm:flex-row">
        <input
          type="search"
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
          placeholder="Buscar por nombre"
          className="min-w-0 flex-1 rounded-lg border border-line bg-sunken px-3 py-2 text-sm text-fg placeholder:text-dim focus:border-accent focus:outline-none"
        />
      </div>

      <div className="overflow-hidden rounded-lg border border-line">
        {!loaded && <p className="px-4 py-6 text-sm text-muted">Cargando…</p>}
        {loaded && folders.length === 0 && (
          <p className="px-4 py-8 text-center text-sm text-muted">
            Aún no hay carpetas guardadas. Guárdalas desde los resultados de búsqueda.
          </p>
        )}
        {loaded && folders.length > 0 && visible.length === 0 && (
          <p className="px-4 py-6 text-sm text-muted">Ninguna carpeta coincide con «{filter}».</p>
        )}
        <ul className="divide-y divide-line">
          {visible.map((folder) => {
            const key = folder.source === 'soulseek'
              ? `${folder.source}|${folder.username}|${folder.directory}`
              : `${folder.source}|${folder.query}`
            const isEditing = editing && folder.source === editing.source && (
              (folder.source === 'soulseek'
                ? editing.username === folder.username && editing.directory === folder.directory
                : editing.query === folder.query)
            )
            return (
              <li key={key} className="group flex items-center gap-3 px-4 py-2.5 hover:bg-surface-2">
                {sourceIcon(folder.source)}
                <div className="min-w-0 flex-1">
                  {isEditing ? (
                    <input
                      autoFocus
                      value={editing.name}
                      onChange={(event) => setEditing({ ...editing, name: event.target.value })}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') commitRename()
                        if (event.key === 'Escape') setEditing(null)
                      }}
                      onBlur={commitRename}
                      className="w-full rounded border border-accent bg-sunken px-2 py-1 text-sm text-fg focus:outline-none"
                    />
                  ) : (
                    <button
                      type="button"
                      onClick={() => setViewFolder(folder)}
                      className="btn-icon block w-full truncate !p-0 text-left text-sm font-medium text-fg hover:!bg-transparent hover:underline"
                      title={`Abrir ${folder.name}`}
                    >
                      {folder.name}
                    </button>
                  )}
                  <p className="mt-0.5 truncate text-[11px] text-muted" style={{ fontFamily: FONT_MONO }}>
                    {folder.source === 'soulseek'
                      ? `@${folder.username} · ${folder.directory}`
                      : `${folder.source === 'youtube' ? 'YouTube' : 'SoundCloud'} · ${folder.query}`
                    }
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  {isEditing ? (
                    <>
                      <button type="button" onMouseDown={(event) => event.preventDefault()} onClick={commitRename} aria-label="Guardar nombre" className="btn-icon flex h-8 w-8 items-center justify-center rounded-lg !p-0 text-accent hover:bg-line">
                        <Check size={15} />
                      </button>
                      <button type="button" onMouseDown={(event) => event.preventDefault()} onClick={() => setEditing(null)} aria-label="Cancelar" className="btn-icon flex h-8 w-8 items-center justify-center rounded-lg !p-0 text-muted hover:bg-line hover:text-fg">
                        <X size={15} />
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => setEditing(folder)}
                        aria-label="Renombrar"
                        title="Renombrar"
                        className="btn-icon flex h-8 w-8 items-center justify-center rounded-lg !p-0 text-muted hover:bg-line hover:text-fg"
                      >
                        <Pencil size={14} />
                      </button>
                      <button
                        type="button"
                        onClick={() => removeFolder(folder)}
                        aria-label="Quitar de guardadas"
                        title="Quitar de guardadas"
                        className="btn-icon flex h-8 w-8 items-center justify-center rounded-lg !p-0 text-muted hover:bg-line hover:text-red-400"
                      >
                        <Trash2 size={14} />
                      </button>
                    </>
                  )}
                </div>
              </li>
            )
          })}
        </ul>
      </div>
    </div>
  )
}
