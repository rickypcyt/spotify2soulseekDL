import { Clock3, Folder, FolderInput, ListMusic, Music, Pause, Play, Search, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { FILE_DRAG_TYPE, FONT_MONO, formatSize, isPlayableFile } from '../constants'
import { usePlayerState } from '../player/usePlayer'
import {
  ALL_KEY,
  ROOT_KEY,
  displayTitle,
  formatClock,
  formatTotalDuration,
  keyOfFile,
  labelForKey,
  playlistOf,
} from '../utils/libraryView'

function Cover({ src, size = 40, className = '' }) {
  const [failed, setFailed] = useState(false)
  if (src && !failed) {
    return (
      <img
        src={src}
        alt=""
        loading="lazy"
        draggable={false}
        onError={() => setFailed(true)}
        style={{ width: size, height: size }}
        className={`shrink-0 rounded-md object-cover ${className}`}
      />
    )
  }
  return (
    <span style={{ width: size, height: size }} className={`flex shrink-0 items-center justify-center rounded-md bg-[#2C303D] text-[#565C6E] ${className}`} aria-hidden="true">
      <Music size={Math.max(14, size / 3)} />
    </span>
  )
}

/** Imagen fantasma al arrastrar varias canciones: «3 canciones». */
function setDragLabel(event, count) {
  if (count < 2) return
  const label = document.createElement('div')
  label.textContent = `${count} canciones`
  label.style.cssText = 'position:fixed;top:-100px;padding:6px 12px;border-radius:8px;background:#7FD8CC;color:#0B0D13;font:600 13px system-ui'
  document.body.appendChild(label)
  event.dataTransfer.setDragImage(label, 10, 10)
  setTimeout(() => label.remove(), 0)
}

export default function LibraryTrackList({
  viewKey,
  files,
  childKeys = [],
  onOpenChild,
  coverFor,
  metadataByPath,
  selection,
  onRowClick,
  sourceId,
  readOnly = false,
  search,
  onSearchChange,
  onMoveRequest,
  onDeleteRequest,
  onDeleteFolder,
}) {
  const player = usePlayerState()
  const playable = files.filter(isPlayableFile)
  const totalSize = files.reduce((sum, file) => sum + (Number(file.size) || 0), 0)
  const totalDuration = files.reduce((sum, file) => sum + (Number(file.duration) || 0), 0)
  const headerCover = files.map((file) => coverFor(file.path)).find(Boolean) || ''
  const showPlaylistColumn = viewKey === ALL_KEY
  const kind = viewKey === ALL_KEY ? 'Biblioteca' : viewKey === ROOT_KEY ? 'Canciones sueltas' : childKeys.length ? 'Carpeta' : 'Playlist'
  const parentPath = viewKey !== ALL_KEY && viewKey !== ROOT_KEY && viewKey.includes('/') ? viewKey.slice(0, viewKey.lastIndexOf('/')) : ''

  const isPlayingFrom = (file) => player.now?.sourceId === sourceId && player.now?.path === file.path
  const playFile = (file) => {
    if (isPlayingFrom(file)) player.actions.toggle()
    else player.actions.play(sourceId, playlistOf(file.path), file.path)
  }
  const playingHere = playable.some(isPlayingFrom) && player.playing

  const gridCols = showPlaylistColumn
    ? 'grid-cols-[2.5rem_minmax(0,1fr)_minmax(0,0.6fr)_4.5rem_4rem_4.5rem]'
    : 'grid-cols-[2.5rem_minmax(0,1fr)_4.5rem_4rem_4.5rem]'

  return (
    <section className="flex min-h-0 flex-col overflow-hidden rounded-xl border border-[#2C303D] bg-[#161822]">
      {/* Cabecera de la playlist */}
      <header className="flex items-end gap-5 border-b border-[#2C303D] bg-gradient-to-b from-[#1F2330] to-[#161822] p-5">
        <Cover src={headerCover} size={112} className="shadow-[0_10px_30px_rgba(0,0,0,0.45)]" />
        <div className="min-w-0 flex-1">
          <p className="text-xs font-medium uppercase tracking-wide text-[#8D93A6]">
            {kind}{parentPath && <span className="normal-case tracking-normal"> · {parentPath}</span>}
          </p>
          <h2 className="mt-1 truncate text-2xl font-bold text-[#E9EAF0] sm:text-3xl" title={labelForKey(viewKey)}>{labelForKey(viewKey)}</h2>
          <p className="mt-1.5 text-xs text-[#8D93A6]" style={{ fontFamily: FONT_MONO }}>
            {playable.length} {playable.length === 1 ? 'canción' : 'canciones'}
            {totalDuration ? ` · ${formatTotalDuration(totalDuration)}` : ''} · {formatSize(totalSize)}
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              disabled={!playable.length}
              onClick={() => (playingHere ? player.actions.toggle() : playable[0] && playFile(playable[0]))}
              title={playingHere ? 'Pausar' : 'Reproducir'}
              aria-label={playingHere ? 'Pausar' : 'Reproducir'}
              className="player-play flex h-11 w-11 items-center justify-center rounded-full transition-transform hover:scale-105 disabled:opacity-40"
            >
              {playingHere ? <Pause size={18} fill="currentColor" strokeWidth={0} /> : <Play size={18} fill="currentColor" strokeWidth={0} className="translate-x-px" />}
            </button>
            <label className="flex min-w-0 items-center gap-2 rounded-full border border-[#2C303D] bg-[#0F1117] px-3 py-1.5 focus-within:border-[#7FD8CC]/70">
              <Search size={14} className="shrink-0 text-[#565C6E]" />
              <input
                type="search"
                value={search}
                onChange={(event) => onSearchChange(event.target.value)}
                placeholder="Buscar en esta lista"
                aria-label="Buscar en esta lista"
                className="input-bare w-40 min-w-0 bg-transparent text-sm text-[#E9EAF0] placeholder-[#565C6E] outline-none"
              />
            </label>
            {!readOnly && selection.size > 0 && (
              <span className="flex items-center gap-1.5 rounded-full bg-[#7FD8CC]/10 px-3 py-1.5 text-xs text-[#7FD8CC]">
                {selection.size} {selection.size === 1 ? 'seleccionada' : 'seleccionadas'}
                <button type="button" onClick={() => onMoveRequest([...selection])} className="btn-icon !p-0 underline hover:text-[#E9EAF0]">mover</button>
                ·
                <button type="button" onClick={() => onDeleteRequest([...selection])} className="btn-icon !p-0 underline hover:text-red-300">borrar</button>
              </span>
            )}
            {!readOnly && viewKey !== ALL_KEY && viewKey !== ROOT_KEY && files.length === 0 && childKeys.length === 0 && onDeleteFolder && (
              <button type="button" onClick={() => onDeleteFolder(viewKey)} className="flex items-center gap-1.5 rounded-full border border-[#2C303D] px-3 py-1.5 text-xs text-[#8D93A6] hover:border-red-400/60 hover:text-red-300">
                <Trash2 size={13} /> Eliminar playlist
              </button>
            )}
          </div>
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {/* Subplaylists de una carpeta */}
        {childKeys.length > 0 && (
          <div className="flex flex-wrap gap-2 border-b border-[#2C303D] p-4">
            {childKeys.map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => onOpenChild(key)}
                className="flex items-center gap-2 rounded-lg border border-[#2C303D] bg-[#0F1117] px-3 py-2 text-sm text-[#E9EAF0] transition-colors hover:border-[#7FD8CC]/50"
              >
                <Folder size={15} className="text-[#7FD8CC]" /> {labelForKey(key)}
              </button>
            ))}
          </div>
        )}

        {files.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-6 py-16 text-center text-sm text-[#8D93A6]">
            <ListMusic size={28} className="text-[#565C6E]" />
            {search ? 'Nada coincide con la búsqueda.' : readOnly ? 'No hay audio aquí.' : 'Esta lista está vacía. Arrastra canciones a su nombre en el panel izquierdo.'}
          </div>
        ) : (
          <div role="grid" aria-label={`Canciones de ${labelForKey(viewKey)}`} aria-multiselectable="true">
            <div role="row" className={`sticky top-0 z-10 grid ${gridCols} items-center gap-3 border-b border-[#2C303D] bg-[#161822] px-4 py-2 text-[11px] uppercase tracking-wide text-[#8D93A6]`}>
              <span className="text-right">#</span>
              <span>Título</span>
              {showPlaylistColumn && <span>Playlist</span>}
              <span>Formato</span>
              <span className="text-right">kbps</span>
              <span className="flex justify-end"><Clock3 size={13} aria-label="Duración" /></span>
            </div>
            {files.map((file, index) => {
              const metadata = metadataByPath?.[file.path] || {}
              const title = displayTitle(file, metadata)
              const artist = metadata.artists?.trim() || ''
              const selected = selection.has(file.path)
              const current = isPlayingFrom(file)
              const playingNow = current && player.playing
              const canPlay = isPlayableFile(file)
              const extension = (file.name.split('.').pop() || '').toUpperCase()
              return (
                <div
                  key={file.path}
                  role="row"
                  aria-selected={selected}
                  draggable={!readOnly}
                  onDragStart={(event) => {
                    const paths = selected ? [...selection] : [file.path]
                    event.dataTransfer.effectAllowed = 'move'
                    event.dataTransfer.setData(FILE_DRAG_TYPE, JSON.stringify({ dir: 'downloads', path: file.path, paths }))
                    setDragLabel(event, paths.length)
                  }}
                  onClick={(event) => onRowClick(file, index, event)}
                  onDoubleClick={() => canPlay && playFile(file)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && canPlay) playFile(file)
                  }}
                  tabIndex={0}
                  className={`group/row grid ${gridCols} cursor-default items-center gap-3 px-4 py-1.5 text-sm outline-none transition-colors focus-visible:ring-1 focus-visible:ring-[#7FD8CC]/60 ${
                    selected ? 'bg-[#2C303D]' : 'hover:bg-[#1E212D]'
                  } ${readOnly ? '' : 'active:cursor-grabbing'}`}
                >
                  <span className="relative flex h-8 items-center justify-end">
                    <span className={`text-xs tabular-nums ${current ? 'text-[#7FD8CC]' : 'text-[#8D93A6]'} ${canPlay ? 'group-hover/row:invisible' : ''}`} style={{ fontFamily: FONT_MONO }}>
                      {playingNow ? '♪' : index + 1}
                    </span>
                    {canPlay && (
                      <button
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation()
                          playFile(file)
                        }}
                        title={playingNow ? 'Pausar' : 'Reproducir'}
                        aria-label={`${playingNow ? 'Pausar' : 'Reproducir'} ${title}`}
                        className="btn-icon invisible absolute right-0 flex h-8 w-8 items-center justify-center !p-0 text-[#E9EAF0] group-hover/row:visible"
                      >
                        {playingNow ? <Pause size={15} fill="currentColor" strokeWidth={0} /> : <Play size={15} fill="currentColor" strokeWidth={0} />}
                      </button>
                    )}
                  </span>
                  <span className="flex min-w-0 items-center gap-3">
                    <Cover src={coverFor(file.path)} size={40} />
                    <span className="min-w-0">
                      <span className={`block truncate font-medium ${current ? 'text-[#7FD8CC]' : 'text-[#E9EAF0]'}`} title={file.path}>{title}</span>
                      <span className="block truncate text-xs text-[#8D93A6]">{artist || (canPlay ? 'Artista desconocido' : 'No es audio')}</span>
                    </span>
                  </span>
                  {showPlaylistColumn && (
                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation()
                        onOpenChild(keyOfFile(file.path))
                      }}
                      className="btn-icon min-w-0 truncate !p-0 text-left text-xs text-[#8D93A6] hover:text-[#E9EAF0] hover:underline"
                    >
                      {labelForKey(keyOfFile(file.path))}
                    </button>
                  )}
                  <span className="text-xs text-[#8D93A6]" style={{ fontFamily: FONT_MONO }}>{extension}</span>
                  <span className="text-right text-xs text-[#8D93A6]" style={{ fontFamily: FONT_MONO }}>
                    {file.bitrate ? Math.round(file.bitrate / 1000) : ''}
                  </span>
                  <span className="flex items-center justify-end gap-1 text-xs text-[#8D93A6]" style={{ fontFamily: FONT_MONO }}>
                    {!readOnly && (
                      <span className="hidden items-center group-hover/row:flex">
                        <button
                          type="button"
                          onClick={(event) => {
                            event.stopPropagation()
                            onMoveRequest(selected ? [...selection] : [file.path])
                          }}
                          title="Mover a otra playlist"
                          aria-label={`Mover ${title}`}
                          className="btn-icon flex h-7 w-7 items-center justify-center !p-0 hover:text-[#E9EAF0]"
                        >
                          <FolderInput size={14} />
                        </button>
                        <button
                          type="button"
                          onClick={(event) => {
                            event.stopPropagation()
                            onDeleteRequest(selected ? [...selection] : [file.path])
                          }}
                          title="Borrar"
                          aria-label={`Borrar ${title}`}
                          className="btn-icon flex h-7 w-7 items-center justify-center !p-0 hover:text-red-300"
                        >
                          <Trash2 size={14} />
                        </button>
                      </span>
                    )}
                    <span className={readOnly ? '' : 'group-hover/row:hidden'}>{formatClock(file.duration)}</span>
                  </span>
                </div>
              )
            })}
          </div>
        )}
      </div>
      {!readOnly && files.length > 0 && (
        <p className="border-t border-[#2C303D] px-4 py-2 text-[11px] text-[#565C6E]">
          Clic para ver detalles · Ctrl/Shift para elegir varias · doble clic para reproducir · arrastra a una playlist de la izquierda para mover
        </p>
      )}
    </section>
  )
}
