import { ChevronDown, ChevronUp, Columns3, Folder, FolderInput, Info, ListMusic, Music, Pause, Play, Search, Trash2, X } from 'lucide-react'
import { startTransition, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { FILE_DRAG_TYPE, FONT_MONO, formatSize, isPlayableFile } from '../constants'
import { usePlayerState } from '../player/usePlayer'
import { useKeepScroll } from '../hooks/useKeepScroll'
import FallbackImage from './FallbackImage'
import FormatBadge from './FormatBadge'
import {
  ALL_KEY,
  ROOT_KEY,
  TEMP_KEY,
  formatClock,
  formatTotalDuration,
  keyOfFile,
  labelForKey,
  playlistOf,
} from '../utils/libraryView'
import {
  LIBRARY_COLUMNS,
  MIN_COLUMN_WIDTH,
  columnWidth,
  isColumnVisible,
  nextSort,
  readColumnPrefs,
  saveColumnPrefs,
  trackArtist,
  trackTitle,
} from '../utils/libraryColumns'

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

/**
 * Menú de columnas visibles (clic derecho en la cabecera o botón «Columnas»),
 * como el de rekordbox. Se cierra al hacer clic fuera o con Escape.
 */
function ColumnMenu({ position, prefs, available, onToggle, onReset, onClose }) {
  const menuRef = useRef(null)
  const [place, setPlace] = useState(position)
  useLayoutEffect(() => {
    const menu = menuRef.current
    if (!menu) return
    const rect = menu.getBoundingClientRect()
    setPlace({
      x: Math.max(8, Math.min(position.x, window.innerWidth - rect.width - 8)),
      y: Math.max(8, Math.min(position.y, window.innerHeight - rect.height - 8)),
    })
  }, [position])
  useEffect(() => {
    const onDown = (event) => {
      if (!menuRef.current?.contains(event.target)) onClose()
    }
    // En captura y en window: que Escape no llegue a quitar la selección de la lista.
    const onKey = (event) => {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      onClose()
    }
    window.addEventListener('pointerdown', onDown, true)
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [onClose])
  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      aria-label="Columnas visibles"
      style={{ left: place.x, top: place.y }}
      className="fixed z-[80] max-h-[70vh] w-56 overflow-y-auto rounded-lg border border-line bg-surface p-1 text-sm shadow-[0_12px_40px_rgba(0,0,0,0.5)]"
    >
      <p className="px-2 pb-1 pt-1.5 text-[11px] uppercase tracking-wide text-dim">Columnas</p>
      {available.map((column) => {
        const checked = isColumnVisible(column, prefs)
        return (
          <label key={column.id} role="menuitemcheckbox" aria-checked={checked} className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-fg hover:bg-surface-2">
            <input type="checkbox" checked={checked} onChange={() => onToggle(column)} className="accent-[rgb(var(--c-accent))]" />
            {column.label}
          </label>
        )
      })}
      <div className="my-1 border-t border-line" />
      <button type="button" onClick={onReset} className="btn-icon w-full rounded-md !px-2 !py-1 text-left text-xs text-muted hover:bg-surface-2 hover:text-fg">
        Restablecer columnas y anchos
      </button>
    </div>,
    document.body,
  )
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
  sort = null,
  onSortChange,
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

  // Columnas: anchos arrastrables y visibles elegibles, guardados entre sesiones.
  const [columnPrefs, setColumnPrefs] = useState(readColumnPrefs)
  const [columnMenu, setColumnMenu] = useState(null) // { x, y }
  const [contextMenu, setContextMenu] = useState(null) // { file, x, y }
  const resizeRef = useRef(null)
  const updatePrefs = (update, persist = true) => {
    setColumnPrefs((current) => {
      const next = update(current)
      if (persist) saveColumnPrefs(next)
      return next
    })
  }
  // «Playlist» solo tiene sentido viendo toda la biblioteca (o buscando en toda).
  const availableColumns = LIBRARY_COLUMNS.filter((column) => column.id !== 'playlist' || showPlaylistColumn)
  const columns = availableColumns.filter((column) => isColumnVisible(column, columnPrefs))
  const ACTIONS_WIDTH = readOnly ? 64 : 112
  const gridTemplate = `${ACTIONS_WIDTH}px ${columns.map((column) => `${columnWidth(column, columnPrefs)}px`).join(' ')} minmax(0,1fr)`
  const tableWidth = ACTIONS_WIDTH + columns.reduce((sum, column) => sum + columnWidth(column, columnPrefs), 0) + 32
  const toggleColumn = (column) => updatePrefs((current) => {
    const visible = isColumnVisible(column, current)
    const hidden = current.hidden.filter((id) => id !== column.id)
    const shown = current.shown.filter((id) => id !== column.id)
    if (visible) hidden.push(column.id)
    else shown.push(column.id)
    return { ...current, hidden, shown }
  })
  const resetColumns = () => {
    updatePrefs(() => ({ widths: {}, hidden: [], shown: [] }))
    setColumnMenu(null)
  }
  const startResize = (event, column) => {
    event.preventDefault()
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    resizeRef.current = { id: column.id, startX: event.clientX, startWidth: columnWidth(column, columnPrefs), min: column.min || MIN_COLUMN_WIDTH }
  }
  const moveResize = (event) => {
    const drag = resizeRef.current
    if (!drag) return
    const width = Math.max(drag.min, Math.round(drag.startWidth + event.clientX - drag.startX))
    updatePrefs((current) => ({ ...current, widths: { ...current.widths, [drag.id]: width } }), false)
  }
  const endResize = () => {
    if (!resizeRef.current) return
    resizeRef.current = null
    updatePrefs((current) => current)
  }
  const resetWidth = (column) => updatePrefs((current) => {
    const widths = { ...current.widths }
    delete widths[column.id]
    return { ...current, widths }
  })
  const openColumnMenu = (event) => {
    event.preventDefault()
    setColumnMenu({ x: event.clientX, y: event.clientY })
  }

  const renderCell = (column, file, { title, artist, current, canPlay }) => {
    const base = 'min-w-0 truncate px-2'
    const mono = column.mono ? { fontFamily: FONT_MONO } : undefined
    const align = column.align === 'right' ? 'text-right' : ''
    switch (column.id) {
      case 'art':
        return <span key={column.id} className="flex items-center justify-center px-1"><Cover src={coverFor(file.path)} size={26} className="!rounded" /></span>
      case 'title':
        return (
          <span key={column.id} className={`${base} flex items-center gap-1 !overflow-visible`}>
            <span className={`min-w-0 flex-1 truncate font-medium ${current ? 'text-accent' : 'text-fg'}`} title={`${title}\n${file.path}`}>{title}</span>
            {onShowDetails && (
              <button
                type="button"
                onClick={(event) => {
                  event.stopPropagation()
                  onShowDetails(file, rowIndexOf(file))
                }}
                onDoubleClick={(event) => event.stopPropagation()}
                title="Mostrar detalles"
                aria-label={`Mostrar detalles de ${title}`}
                className="btn-icon flex h-6 w-6 shrink-0 items-center justify-center rounded-full !p-0 text-muted transition-opacity hover:text-fg focus-visible:opacity-100"
              >
                <Info size={14} />
              </button>
            )}
          </span>
        )
      case 'artist':
        return <span key={column.id} className={`${base} text-muted`} title={artist}>{artist || (canPlay ? '' : 'No es audio')}</span>
      case 'playlist':
        return (
          <span key={column.id} className={base}>
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation()
                onOpenChild(keyOfFile(file.path))
              }}
              className="btn-icon max-w-full truncate !p-0 text-left text-muted hover:text-fg hover:underline"
            >
              {labelForKey(keyOfFile(file.path))}
            </button>
          </span>
        )
      case 'format': {
        const extension = (file.name.split('.').pop() || '').toUpperCase()
        return <span key={column.id} className={`${base} flex items-center`}>{extension && <FormatBadge ext={extension} size="sm" />}</span>
      }
      case 'duration':
        return <span key={column.id} className={`${base} ${align} text-muted`} style={mono}>{formatClock(file.duration)}</span>
      default: {
        const text = column.text ? column.text(file) : ''
        return <span key={column.id} className={`${base} ${align} ${column.id === 'bpm' || column.id === 'key' ? 'text-fg' : 'text-muted'}`} style={mono} title={text}>{text}</span>
      }
    }
  }
  const visibleRows = files.slice(0, rowLimit)
  const indexByPath = new Map(visibleRows.map((file, index) => [file.path, index]))
  const rowIndexOf = (file) => indexByPath.get(file.path) ?? 0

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

      <div ref={scrollRef} className="min-h-0 flex-1 overflow-auto">
        {/* Subplaylists de una carpeta */}
        {childKeys.length > 0 && (
          <div className="sticky left-0 flex w-full flex-wrap gap-2 border-b border-line p-4">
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
          <div className="sticky left-0 flex flex-col items-center gap-2 px-6 py-16 text-center text-sm text-muted">
            <ListMusic size={28} className="text-dim" />
            {search ? 'Nada coincide con la búsqueda.' : isTemp ? 'No hay archivos temporales. Aquí aparecen las previews y descargas que aún no has guardado en una playlist.' : readOnly ? 'No hay audio aquí.' : 'Esta lista está vacía. Arrastra canciones a su nombre en el panel izquierdo.'}
          </div>
        ) : (
          <div role="grid" aria-label={`Canciones de ${labelForKey(viewKey)}`} aria-multiselectable="true" style={{ minWidth: tableWidth }} className="text-[13px]">
            <div
              role="row"
              onContextMenu={openColumnMenu}
              style={{ gridTemplateColumns: gridTemplate }}
              className="sticky top-0 z-10 grid h-8 items-stretch border-b border-line bg-surface-2 pl-2 text-[11px] font-medium text-muted"
            >
              <span role="columnheader" className="flex items-center gap-1 pl-1">
                <span className="w-7 text-right">#</span>
                <button
                  type="button"
                  onClick={(event) => {
                    const rect = event.currentTarget.getBoundingClientRect()
                    setColumnMenu({ x: rect.left, y: rect.bottom + 4 })
                  }}
                  title="Elegir columnas (también con clic derecho en la cabecera)"
                  aria-label="Elegir columnas"
                  className="btn-icon flex h-6 w-6 items-center justify-center !p-0 text-dim hover:text-fg"
                >
                  <Columns3 size={13} />
                </button>
              </span>
              {columns.map((column) => {
                const sorted = sort?.id === column.id ? sort.dir : null
                const sortable = column.sortable !== false && onSortChange
                return (
                  <span
                    key={column.id}
                    role="columnheader"
                    aria-sort={sorted === 'asc' ? 'ascending' : sorted === 'desc' ? 'descending' : 'none'}
                    className="relative flex min-w-0 items-center border-l border-line/70"
                  >
                    <button
                      type="button"
                      disabled={!sortable}
                      onClick={() => onSortChange(nextSort(sort, column.id))}
                      title={sortable ? `Ordenar por ${column.label.toLowerCase()}` : column.label}
                      className={`btn-icon flex h-full min-w-0 flex-1 items-center gap-1 !rounded-none !px-2 !py-0 hover:bg-line/40 hover:text-fg disabled:hover:bg-transparent ${column.align === 'right' ? 'justify-end' : ''} ${sorted ? 'text-accent' : ''}`}
                    >
                      <span className="truncate">{column.short ?? column.label}</span>
                      {sorted === 'asc' && <ChevronUp size={12} className="shrink-0" />}
                      {sorted === 'desc' && <ChevronDown size={12} className="shrink-0" />}
                    </button>
                    {!column.fixed && (
                      <span
                        role="separator"
                        aria-orientation="vertical"
                        aria-label={`Ancho de ${column.label}`}
                        title="Arrastra para cambiar el ancho · doble clic para restablecerlo"
                        onPointerDown={(event) => startResize(event, column)}
                        onPointerMove={moveResize}
                        onPointerUp={endResize}
                        onPointerCancel={endResize}
                        onDoubleClick={() => resetWidth(column)}
                        onClick={(event) => event.stopPropagation()}
                        className="absolute -right-1 top-0 z-10 h-full w-2 cursor-col-resize touch-none after:absolute after:left-1/2 after:top-1.5 after:bottom-1.5 after:w-px after:-translate-x-1/2 after:bg-transparent hover:after:bg-accent"
                      />
                    )}
                  </span>
                )
              })}
              <span />
            </div>
            {visibleRows.map((file, index) => {
              const metadata = metadataByPath?.[file.path] || {}
              const title = trackTitle(file, metadata)
              const artist = trackArtist(file, metadata)
              const selected = selection.has(file.path)
              const current = isPlayingFrom(file)
              const playingNow = current && player.playing
              const canPlay = isPlayableFile(file)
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
                  onContextMenu={(event) => {
                    event.preventDefault()
                    if (!readOnly) {
                      setContextMenu({ file, x: event.clientX, y: event.clientY })
                    }
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && canPlay) playFile(file)
                  }}
                  tabIndex={0}
                  style={{ gridTemplateColumns: gridTemplate }}
                  className={`group/row grid h-9 cursor-default items-center pl-2 outline-none transition-colors focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-accent/60 ${
                    selected ? 'bg-line' : index % 2 ? 'bg-sunken/40 hover:bg-surface-2' : 'hover:bg-surface-2'
                  } ${readOnly ? '' : 'active:cursor-grabbing'}`}
                >
                  <span className="flex h-full items-center gap-0.5 pl-1">
                    <span className={`w-7 shrink-0 text-right text-xs tabular-nums ${current ? 'text-accent' : 'text-dim'}`} style={{ fontFamily: FONT_MONO }}>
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
                        className="btn-icon flex h-6 w-6 shrink-0 items-center justify-center !p-0 text-muted transition-colors hover:text-fg"
                      >
                        {playingNow ? <Pause size={14} fill="currentColor" strokeWidth={0} /> : <Play size={14} fill="currentColor" strokeWidth={0} />}
                      </button>
                    )}
                    {!readOnly && (
                      <>
                        <button
                          type="button"
                          onClick={(event) => {
                            event.stopPropagation()
                            onMoveRequest(selected ? [...selection] : [file.path])
                          }}
                          title={isTemp ? 'Guardar en una playlist' : 'Mover a otra playlist'}
                          aria-label={`Mover ${title}`}
                          className="btn-icon flex h-6 w-6 shrink-0 items-center justify-center !p-0 text-muted transition-opacity hover:text-fg focus-visible:opacity-100"
                        >
                          <FolderInput size={13} />
                        </button>
                        <button
                          type="button"
                          onClick={(event) => {
                            event.stopPropagation()
                            onDeleteRequest(selected ? [...selection] : [file.path])
                          }}
                          title="Borrar"
                          aria-label={`Borrar ${title}`}
                          className="btn-icon flex h-6 w-6 shrink-0 items-center justify-center !p-0 text-muted transition-opacity hover:text-red-300 focus-visible:opacity-100"
                        >
                          <Trash2 size={13} />
                        </button>
                      </>
                    )}
                  </span>
                  {columns.map((column) => renderCell(column, file, { title, artist, current, canPlay }))}
                  <span />
                </div>
              )
            })}
            {hasMoreRows && <div ref={sentinelRef} className="h-px" aria-hidden="true" />}
          </div>
        )}
      </div>
      {!readOnly && files.length > 0 && (
        <p className="border-t border-line px-4 py-2 text-[11px] text-dim">
          Clic para ver detalles · Ctrl/Shift para elegir varias · doble clic para reproducir · arrastra a una playlist de la izquierda para {isTemp ? 'guardarla' : 'mover'} · clic en una cabecera para ordenar, arrastra su borde para cambiar el ancho y clic derecho para elegir columnas
        </p>
      )}
      {columnMenu && (
        <ColumnMenu
          position={columnMenu}
          prefs={columnPrefs}
          available={availableColumns}
          onToggle={toggleColumn}
          onReset={resetColumns}
          onClose={() => setColumnMenu(null)}
        />
      )}
      {contextMenu && createPortal(
        <div
          className="fixed z-[300] rounded-lg border border-line bg-surface p-1 shadow-[0_8px_24px_rgba(0,0,0,0.5)]"
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onClick={() => setContextMenu(null)}
        >
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation()
              onShowDetails(contextMenu.file, rowIndexOf(contextMenu.file))
              setContextMenu(null)
            }}
            className="btn-icon flex w-full items-center gap-2 rounded !px-3 !py-2 text-sm text-fg hover:bg-surface-2"
          >
            <Info size={14} /> Ver detalles
          </button>
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation()
              onDeleteRequest([contextMenu.file.path])
              setContextMenu(null)
            }}
            className="btn-icon flex w-full items-center gap-2 rounded !px-3 !py-2 text-sm text-red-300 hover:bg-surface-2"
          >
            <Trash2 size={14} /> Borrar
          </button>
        </div>,
        document.body,
      )}
    </section>
  )
}
