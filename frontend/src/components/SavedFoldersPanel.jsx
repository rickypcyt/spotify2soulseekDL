import { useState } from 'react'
import { Bookmark, Check, FolderOpen, Pencil, Trash2, X } from 'lucide-react'
import FolderBrowserModal from './FolderBrowserModal'
import { FONT_MONO } from '../constants'
import { usePreview } from '../hooks/usePreview'
import { removeFolder, renameFolder, useSavedFolders } from '../hooks/useSavedFolders'

const NO_TRACKS = []

// Sección «Carpetas»: carpetas de usuarios de Soulseek guardadas desde «Ir a carpeta»,
// para volver a ellas y escuchar o descargar lo que tengan.
export default function SavedFoldersPanel({ localPlaylists = [], fetchDiagnostics, storedFileStreamUrl }) {
  const { folders, loaded } = useSavedFolders()
  const [filter, setFilter] = useState('')
  const [target, setTarget] = useState(null)
  const [editing, setEditing] = useState(null) // { username, directory, name }
  const [destFolder, setDestFolder] = useState('')

  const { previews, startPreview, cancelPreview, savePreviewToLibrary, discardActivePreview } = usePreview({
    tracks: NO_TRACKS,
    outputFolderName: destFolder,
    playlistKey: '',
    fetchDiagnostics,
  })

  const query = filter.trim().toLowerCase()
  const visible = query
    ? folders.filter((folder) => [folder.name, folder.username, folder.directory].some((text) => String(text || '').toLowerCase().includes(query)))
    : folders

  const commitRename = () => {
    if (editing) renameFolder(editing, editing.name)
    setEditing(null)
  }

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div>
        <h2 className="text-xl font-semibold text-fg">Carpetas guardadas</h2>
        <p className="mt-1 text-sm leading-relaxed text-muted">
          Carpetas de otros usuarios de Soulseek. Guárdalas desde «Ir a carpeta» en un resultado de búsqueda (botón <Bookmark size={13} className="inline -mt-0.5" /> Guardar carpeta).
        </p>
      </div>

      <div className="flex flex-col gap-2 sm:flex-row">
        <input
          type="search"
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
          placeholder="Buscar por nombre, usuario o ruta"
          className="min-w-0 flex-1 rounded-lg border border-line bg-sunken px-3 py-2 text-sm text-fg placeholder:text-dim focus:border-accent focus:outline-none"
        />
        <input
          type="text"
          list="saved-folders-playlists"
          value={destFolder}
          onChange={(event) => setDestFolder(event.target.value)}
          placeholder="Playlist donde guardar las descargas"
          title="Al pulsar «Guardar en biblioteca» en un archivo, se guarda en esta carpeta de tu biblioteca"
          className="min-w-0 rounded-lg border border-line bg-sunken px-3 py-2 text-sm text-fg placeholder:text-dim focus:border-accent focus:outline-none sm:w-72"
        />
        <datalist id="saved-folders-playlists">
          {localPlaylists.map((name) => <option key={name} value={name} />)}
        </datalist>
      </div>

      <div className="overflow-hidden rounded-lg border border-line">
        {!loaded && <p className="px-4 py-6 text-sm text-muted">Cargando…</p>}
        {loaded && folders.length === 0 && (
          <p className="px-4 py-8 text-center text-sm text-muted">
            Aún no hay carpetas guardadas. Haz clic en la ruta de un resultado de Soulseek y pulsa «Guardar carpeta».
          </p>
        )}
        {loaded && folders.length > 0 && visible.length === 0 && (
          <p className="px-4 py-6 text-sm text-muted">Ninguna carpeta coincide con «{filter}».</p>
        )}
        <ul className="divide-y divide-line">
          {visible.map((folder) => {
            const key = `${folder.username}|${folder.directory}`
            const isEditing = editing && editing.username === folder.username && editing.directory === folder.directory
            return (
              <li key={key} className="group flex items-center gap-3 px-4 py-2.5 hover:bg-surface-2">
                <FolderOpen size={18} className="shrink-0 text-accent" />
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
                      onClick={() => setTarget({ username: folder.username, directory: folder.directory, filename: '' })}
                      className="btn-icon block w-full truncate !p-0 text-left text-sm font-medium text-fg hover:!bg-transparent hover:underline"
                      title={`Abrir ${folder.directory}`}
                    >
                      {folder.name || folder.directory}
                    </button>
                  )}
                  <p className="mt-0.5 truncate text-[11px] text-muted" style={{ fontFamily: FONT_MONO }} title={folder.directory}>
                    {folder.username} · {folder.directory}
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
                        onClick={() => setEditing({ username: folder.username, directory: folder.directory, name: folder.name || '' })}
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

      <FolderBrowserModal
        key={target ? `${target.username}|${target.directory}` : 'closed'}
        target={target}
        onClose={() => setTarget(null)}
        previews={previews}
        onStartPreview={(file) => startPreview(file, undefined)}
        onCancelPreview={cancelPreview}
        onSavePreview={(preview) => savePreviewToLibrary(preview, destFolder)}
        onDiscardPreview={discardActivePreview}
        storedFileStreamUrl={storedFileStreamUrl}
      />
    </div>
  )
}
