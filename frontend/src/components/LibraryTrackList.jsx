import { Clock3, Folder, FolderInput, Info, ListMusic, Music, Pause, Play, Search, Trash2, X } from 'lucide-react'
import { startTransition, useEffect, useRef, useState } from 'react'
import { FILE_DRAG_TYPE, FONT_MONO, formatSize, isPlayableFile } from '../constants'
import { usePlayerState } from '../player/usePlayer'
import { useKeepScroll } from '../hooks/useKeepScroll'
import FallbackImage from './FallbackImage'
import FormatBadge from './FormatBadge'
import {
  ALL_KEY,
  ROOT_KEY,
  TEMP_KEY,
  displayTitle,
  formatClock,
  formatTotalDuration,
  keyOfFile,
  labelForKey,
  playlistOf,
} from '../utils/libraryView'

const ROW_BATCH = 120

function Cover({ src, srcs, size = 40, className = '' }) {
  return (
    <FallbackImage
      srcs={srcs || [src]}
      style={{ width: size, height: size }}
      className={`shrink-0 rounded-md object-cover ${className}`}
      fallback={(
        <span style={{ width: size, height: size }} className={`flex shrink-0 items-center justify-center rounded-md bg-line text-dim ${className}`} aria-hidden="true">
          <Music size={Math.max(14, size / 3)} />
        </span>
      )}
    />
  )
}

/**
 * Campo de búsqueda con estado propio: lo que se escribe aparece al instante y
 * el filtrado de la lista va en una transición de baja prioridad, así teclear
 * nunca espera a que se repinte la biblioteca.
 */
function SearchField({ value, onChange, placeholder }) {
  const [draft, setDraft] = useState(value)
  const sentRef = useRef(value)
  // Si el valor cambia desde fuera (p. ej. al abrir otra playlist), se adopta.
  useEffect(() => {
    if (value !== sentRef.current) {
      sentRef.current = value
      setDraft(value)
    }
  }, [value])
  const update = (next) => {
    setDraft(next)
    sentRef.current = next
    startTransition(() => onChange(next))
  }
  return (
    <>
      <input
        value={draft}
        onChange={(event) => update(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && draft) {
            event.stopPropagation()
            update('')
          }
        }}
        placeholder={placeholder}
        aria-label="Buscar canciones"
        className="input-bare min-w-0 flex-1 bg-transparent py-0.5 text-sm text-fg placeholder-dim outline-none"
      />
      {draft && (
        <button
          type="button"
          onClick={() => update('')}
          aria-label="Borrar búsqueda"
          className="btn-icon shrink-0 !p-0.5 text-dim hover:text-fg"
        >
          <X size={14} />
        </button>
      )}
    </>
  )
}

/** Imagen fantasma al arrastrar varias canciones: «3 canciones». */
function setDragLabel(event, count) {
  if (count < 2) return
  const label = document.createElement('div')
  label.textContent = `${count} canciones`
  label.style.cssText = 'position:fixed;top:-100px;padding:6px 12px;border-radius:8px;background:rgb(var(--c-accent));color:rgb(var(--c-sunken));font:600 13px system-ui'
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
  onShowDetails,
  sourceId,
  readOnly = false,
  search,
  onSearchChange,
  searchScope = null,      // 'list' | 'all' | null (sin selector, p. ej. Temporales)
  onSearchScopeChange,
  searchingAll = false,
  onMoveRequest,
  onDeleteRequest,
  onDeleteFolder,
  dir = 'downloads', // carpeta de origen de lo que se arrastra ('previews' en Temporales)
  playlistFor = playlistOf,
  headerActions = null,
}) {
  const player = usePlayerState()
  // Solo se pintan las primeras filas; el resto entra al acercarse al final con
  // el scroll. Así filtrar una biblioteca grande no repinta miles de filas.
  const [rowLimit, setRowLimit] = useState(ROW_BATCH)
  const listKey = `${viewKey}\n${searchScope}\n${search}`
  const [limitFor, setLimitFor] = useState(listKey)
  if (limitFor !== listKey) {
    setLimitFor(listKey)
    setRowLimit(ROW_BATCH)
  }
  const scrollRef = useRef(null)
  useKeepScroll(scrollRef)
  const sentinelRef = useRef(null)
  const hasMoreRows = files.length > rowLimit
  useEffect(() => {
    const sentinel = sentinelRef.current
    if (!hasMoreRows || !sentinel) return undefined
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) setRowLimit((current) => current + ROW_BATCH)
    }, { root: scrollRef.current, rootMargin: '600px 0px' })
    observer.observe(sentinel)
    return () => observer.disconnect()
  }, [hasMoreRows, rowLimit])
  const playable = files.filter(isPlayableFile)
  const totalSize = files.reduce((sum, file) => sum + (Number(file.size) || 0), 0)
  const totalDuration = files.reduce((sum, file) => sum + (Number(file.duration) || 0), 0)
  // Portada de la playlist: la del primer track (o el siguiente si no tiene).
  const headerCovers = files.slice(0, 4).map((file) => coverFor(file.path)).filter(Boolean)
  const showPlaylistColumn = viewKey === ALL_KEY || searchingAll
  const isTemp = viewKey === TEMP_KEY
  const kind = viewKey === ALL_KEY ? 'Biblioteca' : isTemp ? 'Sin guardar' : viewKey === ROOT_KEY ? 'Canciones sueltas' : childKeys.length ? 'Carpeta' : 'Playlist'
  const parentPath = viewKey !== ALL_KEY && viewKey !== ROOT_KEY && !isTemp && viewKey.includes('/') ? viewKey.slice(0, viewKey.lastIndexOf('/')) : ''

  const isPlayingFrom = (file) => player.now?.sourceId === sourceId && player.now?.path === file.path
  const playFile = (file) => {
    if (isPlayingFrom(file)) player.actions.toggle()
    else player.actions.play(sourceId, playlistFor(file.path), file.path)
  }
  const playingHere = playable.some(isPlayingFrom) && player.playing

  // Formato y kbps solo desde lg: en pantallas medianas el título necesita el sitio.
  const gridCols = showPlaylistColumn
    ? 'grid-cols-[5.5rem_minmax(0,1fr)_minmax(0,0.6fr)_4.5rem] lg:grid-cols-[5.5rem_minmax(0,1fr)_minmax(0,0.6fr)_4.5rem_4rem_4.5rem]'
    : 'grid-cols-[5.5rem_minmax(0,1fr)_4.5rem] lg:grid-cols-[5.5rem_minmax(0,1fr)_4.5rem_4rem_4.5rem]'

  return (
    <section className="flex min-h-0 flex-col overflow-hidden rounded-xl border border-line bg-surface">
      {/* Cabecera de la playlist */}
      <header className="flex items-end gap-5 border-b border-line bg-gradient-to-br from-accent/15 via-surface to-accent-2/15 p-4">
        <Cover srcs={headerCovers} size={112} className="shadow-[0_10px_30px_rgba(0,0,0,0.45)]" />
        <div className="min-w-0 flex-1">
          <p className="text-xs font-medium uppercase tracking-wide text-muted">
            {kind}{parentPath && <span className="normal-case tracking-normal"> · {parentPath}</span>}
          </p>
          <h2 className="mt-1 truncate text-2xl font-bold text-fg sm:text-3xl" title={labelForKey(viewKey)}>{labelForKey(viewKey)}</h2>
          <p className="mt-1.5 text-xs text-muted" style={{ fontFamily: FONT_MONO }}>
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
            <div className="flex min-w-0 flex-1 basis-72 items-center gap-2 rounded-full border border-line bg-sunken py-1 pl-3 pr-1 focus-within:border-accent/70 sm:max-w-md">
              <Search size={15} className="shrink-0 text-dim" />
              <SearchField
                value={search}
                onChange={onSearchChange}
                placeholder={searchScope === 'all' ? 'Buscar canción, artista o carpeta…' : 'Buscar en esta lista…'}
              />
              {searchScope && viewKey !== ALL_KEY && (
                <div className="flex shrink-0 rounded-full bg-line/60 p-0.5 text-[11px]" role="group" aria-label="Dónde buscar">
                  {[['all', 'Toda'], ['list', 'Esta lista']].map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      onClick={() => onSearchScopeChange(value)}
                      aria-pressed={searchScope === value}
                      title={value === 'all' ? 'Buscar en toda la biblioteca' : 'Buscar solo en la lista abierta'}
                      className={`rounded-full px-2 py-0.5 transition-colors ${searchScope === value ? 'bg-surface text-fg' : 'text-muted hover:text-fg'}`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              )}
            </div>
            {search.trim() && (
              <span className="text-xs text-muted">
                {files.length} {files.length === 1 ? 'resultado' : 'resultados'}{searchingAll ? ' en toda la biblioteca' : ''}
              </span>
            )}
            {!readOnly && selection.size > 0 && (
              <span className="flex items-center gap-1.5 rounded-full bg-accent/10 px-3 py-1.5 text-xs text-accent">
                {selection.size} {selection.size === 1 ? 'seleccionada' : 'seleccionadas'}
                <button type="button" onClick={() => onMoveRequest([...selection])} className="btn-icon !p-0 underline hover:text-fg">mover</button>
                ·
                <button type="button" onClick={() => onDeleteRequest([...selection])} className="btn-icon !p-0 underline hover:text-red-300">borrar</button>
              </span>
            )}
            {headerActions}
            {!readOnly && viewKey !== ALL_KEY && viewKey !== ROOT_KEY && !isTemp && files.length === 0 && childKeys.length === 0 && onDeleteFolder && (
              <button type="button" onClick={() => onDeleteFolder(viewKey)} className="flex items-center gap-1.5 rounded-full border border-line px-3 py-1.5 text-xs text-muted hover:border-red-400/60 hover:text-red-300">
                <Trash2 size={13} /> Eliminar playlist
              </button>
            )}
          </div>
        </div>
      </header>

      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto">
        {/* Subplaylists de una carpeta */}
        {childKeys.length > 0 && (
          <div className="flex flex-wrap gap-2 border-b border-line p-4">
            {childKeys.map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => onOpenChild(key)}
                className="flex items-center gap-2 rounded-lg border border-line bg-sunken px-3 py-2 text-sm text-fg transition-colors hover:border-accent/50"
              >
                <Folder size={15} className="text-accent" /> {labelForKey(key)}
              </button>
            ))}
          </div>
        )}

        {files.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-6 py-16 text-center text-sm text-muted">
            <ListMusic size={28} className="text-dim" />
            {search ? 'Nada coincide con la búsqueda.' : isTemp ? 'No hay archivos temporales. Aquí aparecen las previews y descargas que aún no has guardado en una playlist.' : readOnly ? 'No hay audio aquí.' : 'Esta lista está vacía. Arrastra canciones a su nombre en el panel izquierdo.'}
          </div>
        ) : (
          <div role="grid" aria-label={`Canciones de ${labelForKey(viewKey)}`} aria-multiselectable="true">
            <div role="row" className={`sticky top-0 z-10 grid ${gridCols} items-center gap-3 border-b border-line bg-surface px-4 py-2 text-[11px] uppercase tracking-wide text-muted`}>
              <span className="text-right">#</span>
              <span>Título</span>
              {showPlaylistColumn && <span>Playlist</span>}
              <span className="hidden lg:block">Formato</span>
              <span className="hidden text-right lg:block">kbps</span>
              <span className="flex justify-end"><Clock3 size={13} aria-label="Duración" /></span>
            </div>
            {files.slice(0, rowLimit).map((file, index) => {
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
                    event.dataTransfer.setData(FILE_DRAG_TYPE, JSON.stringify({ dir, path: file.path, paths }))
                    setDragLabel(event, paths.length)
                  }}
                  onClick={(event) => onRowClick(file, index, event)}
                  onDoubleClick={() => canPlay && playFile(file)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && canPlay) playFile(file)
                  }}
                  tabIndex={0}
                  className={`group/row grid ${gridCols} cursor-default items-center gap-3 px-4 py-1.5 text-sm outline-none transition-colors focus-visible:ring-1 focus-visible:ring-accent/60 ${
                    selected ? 'bg-line' : 'hover:bg-surface-2'
                  } ${readOnly ? '' : 'active:cursor-grabbing'}`}
                >
                  <span className="flex h-8 items-center gap-0.5">
                    <span className={`w-5 shrink-0 text-right text-xs tabular-nums ${current ? 'text-accent' : 'text-muted'}`} style={{ fontFamily: FONT_MONO }}>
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
                        className="btn-icon flex h-7 w-7 shrink-0 items-center justify-center !p-0 text-muted transition-colors hover:text-fg"
                      >
                        {playingNow ? <Pause size={15} fill="currentColor" strokeWidth={0} /> : <Play size={15} fill="currentColor" strokeWidth={0} />}
                      </button>
                    )}
                    {!readOnly && (
                      <button
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation()
                          onDeleteRequest(selected ? [...selection] : [file.path])
                        }}
                        title="Borrar"
                        aria-label={`Borrar ${title}`}
                        className="btn-icon flex h-7 w-7 shrink-0 items-center justify-center !p-0 text-muted transition-colors hover:text-red-300"
                      >
                        <Trash2 size={14} />
                      </button>
                    )}
                  </span>
                  <span className="flex min-w-0 items-center gap-3">
                    <Cover src={coverFor(file.path)} size={40} />
                    <span className="min-w-0 flex-1">
                      <span className={`block truncate font-medium ${current ? 'text-accent' : 'text-fg'}`} title={file.path}>{title}</span>
                      <span className="block truncate text-xs text-muted">{artist || (canPlay ? 'Artista desconocido' : 'No es audio')}</span>
                    </span>
                    {onShowDetails && (
                      <button
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation()
                          onShowDetails(file, index)
                        }}
                        onDoubleClick={(event) => event.stopPropagation()}
                        title="Mostrar detalles"
                        aria-label={`Mostrar detalles de ${title}`}
                        className="btn-icon flex h-7 w-7 shrink-0 items-center justify-center rounded-full !p-0 text-muted transition-opacity hover:text-fg focus-visible:opacity-100 md:opacity-0 md:group-hover/row:opacity-100"
                      >
                        <Info size={15} />
                      </button>
                    )}
                  </span>
                  {showPlaylistColumn && (
                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation()
                        onOpenChild(keyOfFile(file.path))
                      }}
                      className="btn-icon min-w-0 truncate !p-0 text-left text-xs text-muted hover:text-fg hover:underline"
                    >
                      {labelForKey(keyOfFile(file.path))}
                    </button>
                  )}
                  <span className="hidden lg:block">{extension && <FormatBadge ext={extension} size="sm" />}</span>
                  <span className="hidden text-right text-xs text-muted lg:block" style={{ fontFamily: FONT_MONO }}>
                    {file.bitrate ? Math.round(file.bitrate / 1000) : ''}
                  </span>
                  <span className="flex items-center justify-end gap-1 text-xs text-muted" style={{ fontFamily: FONT_MONO }}>
                    {!readOnly && (
                      <span className="flex items-center">
                        <button
                          type="button"
                          onClick={(event) => {
                            event.stopPropagation()
                            onMoveRequest(selected ? [...selection] : [file.path])
                          }}
                          title={isTemp ? 'Guardar en una playlist' : 'Mover a otra playlist'}
                          aria-label={`Mover ${title}`}
                          className="btn-icon flex h-7 w-7 items-center justify-center !p-0 text-muted transition-colors hover:text-fg"
                        >
                          <FolderInput size={14} />
                        </button>
                      </span>
                    )}
                    <span>{formatClock(file.duration)}</span>
                  </span>
                </div>
              )
            })}
            {hasMoreRows && <div ref={sentinelRef} className="h-px" aria-hidden="true" />}
          </div>
        )}
      </div>
      {!readOnly && files.length > 0 && (
        <p className="border-t border-line px-4 py-2 text-[11px] text-dim">
          Clic para ver detalles · Ctrl/Shift para elegir varias · doble clic para reproducir · arrastra a una playlist de la izquierda para {isTemp ? 'guardarla' : 'mover'}
        </p>
      )}
    </section>
  )
}
