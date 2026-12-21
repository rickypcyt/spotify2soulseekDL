import { Activity, ChevronDown, ChevronUp, Columns3, FilePenLine, Folder, FolderInput, Info, ListMusic, LoaderCircle, Music, Pause, Pencil, Play, Search, Tag, Trash2, Wand2, X } from 'lucide-react'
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
  ROW_DENSITIES,
  DEFAULT_DENSITY,
  columnWidth,
  isColumnVisible,
  moveColumn,
  nextSort,
  orderColumns,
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
function ColumnMenu({ position, prefs, available, onToggle, onDensity, onReset, onClose }) {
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
      <p className="px-2 pb-1 pt-1.5 text-[11px] uppercase tracking-wide text-dim">Tamaño de filas</p>
      <div className="mx-1 mb-1 grid grid-cols-4 gap-0.5 rounded-md bg-sunken p-0.5" role="radiogroup" aria-label="Tamaño de filas">
        {Object.entries(ROW_DENSITIES).map(([id, density]) => {
          const active = (prefs.density || DEFAULT_DENSITY) === id
          return (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => onDensity(id)}
              title={density.label}
              className={`btn-icon rounded !px-1 !py-1 text-[11px] ${active ? 'bg-surface-2 text-accent' : 'text-muted hover:text-fg'}`}
            >
              {density.label}
            </button>
          )
        })}
      </div>
      <div className="my-1 border-t border-line" />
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
  onEditMetadata,
  onSearchMetadata,
  onSyncBpm,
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
  onRenameFolder,          // (ruta actual, ruta nueva): renombrar la playlist desde su título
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
  // Arrastrar en el hueco bajo las filas mueve la tabla horizontalmente.
  const startPan = (event) => {
    const scroller = scrollRef.current
    if (event.button !== 0 || !scroller) return
    event.preventDefault()
    const target = event.currentTarget
    const startX = event.clientX
    const startLeft = scroller.scrollLeft
    target.setPointerCapture(event.pointerId)
    const move = (moveEvent) => {
      scroller.scrollLeft = startLeft - (moveEvent.clientX - startX)
    }
    const end = () => {
      target.removeEventListener('pointermove', move)
      target.removeEventListener('pointerup', end)
      target.removeEventListener('pointercancel', end)
    }
    target.addEventListener('pointermove', move)
    target.addEventListener('pointerup', end)
    target.addEventListener('pointercancel', end)
  }
  const playable = files.filter(isPlayableFile)
  const totalSize = files.reduce((sum, file) => sum + (Number(file.size) || 0), 0)
  const totalDuration = files.reduce((sum, file) => sum + (Number(file.duration) || 0), 0)
  // Portada de la playlist: la del primer track (o el siguiente si no tiene).
  const headerCovers = files.slice(0, 4).map((file) => coverFor(file.path)).filter(Boolean)
  const showPlaylistColumn = viewKey === ALL_KEY || searchingAll
  const isTemp = viewKey === TEMP_KEY
  const kind = viewKey === ALL_KEY ? 'Biblioteca' : isTemp ? 'Sin guardar' : viewKey === ROOT_KEY ? 'Canciones sueltas' : childKeys.length ? 'Carpeta' : 'Playlist'
  const parentPath = viewKey !== ALL_KEY && viewKey !== ROOT_KEY && !isTemp && viewKey.includes('/') ? viewKey.slice(0, viewKey.lastIndexOf('/')) : ''

  // Título editable: clic en el nombre (o el lápiz), Enter guarda, Escape cancela.
  const [titleDraft, setTitleDraft] = useState(null)
  if (titleDraft !== null && titleDraft.key !== viewKey) setTitleDraft(null)
  const startTitleEdit = () => setTitleDraft({ key: viewKey, value: labelForKey(viewKey) })
  const submitTitle = () => {
    if (!titleDraft) return
    const leaf = titleDraft.value.trim().replace(/[\\/]+/g, ' ')
    setTitleDraft(null)
    if (!leaf || leaf === labelForKey(viewKey)) return
    onRenameFolder?.(viewKey, parentPath ? `${parentPath}/${leaf}` : leaf)
  }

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
  // Canciones cuyo BPM se está calculando (una a una, desde la fila o el menú).
  const [bpmBusy, setBpmBusy] = useState(() => new Set())
  const syncBpm = async (path) => {
    if (!onSyncBpm || bpmBusy.has(path)) return
    setBpmBusy((current) => new Set(current).add(path))
    try {
      await onSyncBpm(path)
    } finally {
      setBpmBusy((current) => {
        const next = new Set(current)
        next.delete(path)
        return next
      })
    }
  }
  const resizeRef = useRef(null)

  const contextMenuRef = useRef(null)
  // Cerrar el menú contextual al pulsar fuera (clic izquierdo o derecho), con Escape,
  // al hacer scroll o al cambiar el tamaño de la ventana.
  useEffect(() => {
    if (!contextMenu) return undefined
    const close = () => setContextMenu(null)
    const onPointerDown = (event) => {
      if (contextMenuRef.current?.contains(event.target)) return
      close()
    }
    const onKey = (event) => {
      if (event.key === 'Escape') close()
    }
    window.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('scroll', close, true)
    window.addEventListener('resize', close)
    window.addEventListener('blur', close)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('resize', close)
      window.removeEventListener('blur', close)
      window.removeEventListener('keydown', onKey)
    }
  }, [contextMenu])
  const updatePrefs = (update, persist = true) => {
    setColumnPrefs((current) => {
      const next = update(current)
      if (persist) saveColumnPrefs(next)
      return next
    })
  }
  // «Playlist» solo tiene sentido viendo toda la biblioteca (o buscando en toda).
  const availableColumns = orderColumns(LIBRARY_COLUMNS.filter((column) => column.id !== 'playlist' || showPlaylistColumn), columnPrefs)
  const columns = availableColumns.filter((column) => isColumnVisible(column, columnPrefs))
  // Reordenar columnas arrastrando su cabecera.
  const [columnDrag, setColumnDrag] = useState(null) // { from, over, after }
  const dropColumn = () => {
    if (columnDrag?.over && columnDrag.over !== columnDrag.from) {
      const { from, over, after } = columnDrag
      updatePrefs((current) => ({ ...current, order: moveColumn(current, from, over, after) }))
    }
    setColumnDrag(null)
  }
  const ACTIONS_WIDTH = 64 + (!readOnly && onSearchMetadata ? 24 : 0) + (!readOnly && onSyncBpm ? 24 : 0)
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
  const density = ROW_DENSITIES[columnPrefs.density] || ROW_DENSITIES[DEFAULT_DENSITY]
  const setDensity = (id) => updatePrefs((current) => ({ ...current, density: id }))
  const resetColumns = () => {
    updatePrefs((current) => ({ widths: {}, hidden: [], shown: [], order: [], density: current.density }))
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
        return <span key={column.id} className="flex items-center justify-center px-1"><Cover src={coverFor(file.path)} size={density.cover} className="!rounded" /></span>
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
          {titleDraft ? (
            <h2 className="mt-1 text-2xl font-bold text-fg sm:text-3xl">
            <input
              autoFocus
              value={titleDraft.value}
              onChange={(event) => setTitleDraft((current) => ({ ...current, value: event.target.value }))}
              onFocus={(event) => event.target.select()}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  submitTitle()
                } else if (event.key === 'Escape') {
                  event.stopPropagation()
                  setTitleDraft(null)
                }
              }}
              onBlur={submitTitle}
              aria-label="Nuevo nombre de la playlist"
              className="w-full min-w-0 rounded-md px-2 py-0.5 outline-none"
              style={{ font: 'inherit' }}
            />
            </h2>
          ) : onRenameFolder ? (
            <h2 className="mt-1 text-2xl font-bold text-fg sm:text-3xl">
              <button
                type="button"
                onClick={startTitleEdit}
                title={`${labelForKey(viewKey)} · clic para cambiar el nombre`}
                className="group btn-icon flex max-w-full items-center gap-2 !p-0 text-left"
                style={{ font: 'inherit' }}
              >
                <span className="truncate">{labelForKey(viewKey)}</span>
                <Pencil size={16} className="shrink-0 text-dim opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" />
              </button>
            </h2>
          ) : (
            <h2 className="mt-1 truncate text-2xl font-bold text-fg sm:text-3xl" title={labelForKey(viewKey)}>{labelForKey(viewKey)}</h2>
          )}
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

      <div ref={scrollRef} className="flex min-h-0 flex-1 flex-col overflow-auto [&>*]:shrink-0">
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
          <div role="grid" aria-label={`Canciones de ${labelForKey(viewKey)}`} aria-multiselectable="true" style={{ minWidth: tableWidth, fontSize: density.font }}>
            <div
              role="row"
              onContextMenu={openColumnMenu}
              style={{ gridTemplateColumns: gridTemplate }}
              className="sticky top-0 z-10 grid h-8 items-stretch border-b border-line bg-surface-2 text-[11px] font-medium text-muted"
            >
              <span role="columnheader" className="flex items-center gap-0.5 pl-1.5">
                <span className="w-7 shrink-0 text-left">#</span>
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
                const dropHere = columnDrag && columnDrag.over === column.id && columnDrag.from !== column.id
                return (
                  <span
                    key={column.id}
                    role="columnheader"
                    aria-sort={sorted === 'asc' ? 'ascending' : sorted === 'desc' ? 'descending' : 'none'}
                    draggable
                    onDragStart={(event) => {
                      // Si se está cambiando el ancho, no arrastrar la columna.
                      if (resizeRef.current) {
                        event.preventDefault()
                        return
                      }
                      event.dataTransfer.effectAllowed = 'move'
                      event.dataTransfer.setData('application/x-soulseek-column', column.id)
                      setColumnDrag({ from: column.id, over: null, after: false })
                    }}
                    onDragOver={(event) => {
                      if (!columnDrag) return
                      event.preventDefault()
                      event.dataTransfer.dropEffect = 'move'
                      const rect = event.currentTarget.getBoundingClientRect()
                      const after = event.clientX > rect.left + rect.width / 2
                      if (columnDrag.over !== column.id || columnDrag.after !== after) setColumnDrag({ ...columnDrag, over: column.id, after })
                    }}
                    onDrop={(event) => {
                      event.preventDefault()
                      dropColumn()
                    }}
                    onDragEnd={() => setColumnDrag(null)}
                    title="Arrastra para mover la columna"
                    className={`relative flex min-w-0 items-center border-l border-line/70 ${columnDrag?.from === column.id ? 'opacity-40' : ''} ${dropHere ? (columnDrag.after ? 'shadow-[inset_-2px_0_0_rgb(var(--c-accent))]' : 'shadow-[inset_2px_0_0_rgb(var(--c-accent))]') : ''}`}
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
                        draggable={false}
                        onDragStart={(event) => {
                          event.preventDefault()
                          event.stopPropagation()
                        }}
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
                  onDoubleClick={() => {
                    // Doble clic siempre reproduce (nunca pausa): reinicia si ya es la actual.
                    if (canPlay) player.actions.play(sourceId, playlistFor(file.path), file.path)
                  }}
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
                  style={{ gridTemplateColumns: gridTemplate, height: density.row }}
                  className={`group/row grid cursor-default items-center outline-none transition-colors focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-accent/60 ${
                    selected ? 'bg-line' : index % 2 ? 'bg-sunken/40 hover:bg-surface-2' : 'hover:bg-surface-2'
                  } ${readOnly ? '' : 'active:cursor-grabbing'}`}
                >
                  <span className="flex h-full items-center gap-0.5 pl-1.5">
                    <span className={`w-7 shrink-0 text-left text-xs tabular-nums ${current ? 'text-accent' : 'text-dim'}`} style={{ fontFamily: FONT_MONO }}>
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
                    {!readOnly && onSearchMetadata && (
                      <button
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation()
                          onSearchMetadata(file.path)
                        }}
                        title="Buscar metadatos en Spotify"
                        aria-label={`Buscar metadatos de ${title}`}
                        className="btn-icon flex h-6 w-6 shrink-0 items-center justify-center !p-0 text-muted transition-opacity hover:text-accent focus-visible:opacity-100"
                      >
                        <Wand2 size={13} />
                      </button>
                    )}
                    {!readOnly && onSyncBpm && (
                      <button
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation()
                          syncBpm(file.path)
                        }}
                        disabled={bpmBusy.has(file.path)}
                        title="Calcular BPM (Deezer o análisis del audio)"
                        aria-label={`Calcular BPM de ${title}`}
                        className="btn-icon flex h-6 w-6 shrink-0 items-center justify-center !p-0 text-muted transition-opacity hover:text-accent focus-visible:opacity-100"
                      >
                        {bpmBusy.has(file.path) ? <LoaderCircle size={13} className="animate-spin" /> : <Activity size={13} />}
                      </button>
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
        {files.length > 0 && (
          // Espacio libre bajo las filas: arrastrar aquí desplaza la tabla en horizontal.
          <div
            aria-hidden="true"
            onPointerDown={startPan}
            className="sticky left-0 min-h-12 w-full grow cursor-grab touch-none active:cursor-grabbing"
          />
        )}
      </div>
      {columnMenu && (
        <ColumnMenu
          position={columnMenu}
          prefs={columnPrefs}
          available={availableColumns}
          onToggle={toggleColumn}
          onDensity={setDensity}
          onReset={resetColumns}
          onClose={() => setColumnMenu(null)}
        />
      )}
      {contextMenu && createPortal(
        <div
          ref={contextMenuRef}
          role="menu"
          className="fixed z-[300] min-w-[13rem] rounded-lg border border-line bg-surface p-1 shadow-[0_8px_24px_rgba(0,0,0,0.5)]"
          style={{
            left: Math.max(8, Math.min(contextMenu.x, window.innerWidth - 224)),
            top: Math.max(8, Math.min(contextMenu.y, window.innerHeight - 220)),
          }}
          onContextMenu={(event) => event.preventDefault()}
        >
          {[
            onShowDetails && { icon: Info, label: 'Ver detalles', run: () => onShowDetails(contextMenu.file, rowIndexOf(contextMenu.file)) },
            onEditMetadata && { icon: FilePenLine, label: 'Editar metadatos', run: () => onEditMetadata(contextMenu.file, rowIndexOf(contextMenu.file)) },
            onSearchMetadata && { icon: Wand2, label: 'Buscar metadatos en Spotify', run: () => onSearchMetadata(contextMenu.file.path) },
            onSyncBpm && { icon: Activity, label: 'Calcular BPM', run: () => syncBpm(contextMenu.file.path) },
            onMoveRequest && { icon: FolderInput, label: isTemp ? 'Guardar en una playlist' : 'Mover a otra playlist', run: () => onMoveRequest([contextMenu.file.path]) },
            onDeleteRequest && { icon: Trash2, label: 'Borrar', danger: true, run: () => onDeleteRequest([contextMenu.file.path]) },
          ].filter(Boolean).map(({ icon: Icon, label, danger, run }) => (
            <button
              key={label}
              type="button"
              role="menuitem"
              onClick={(event) => {
                event.stopPropagation()
                setContextMenu(null)
                run()
              }}
              className={`btn-icon flex w-full items-center gap-2 rounded !px-3 !py-2 text-left text-sm hover:bg-surface-2 ${danger ? 'text-red-300' : 'text-fg'}`}
            >
              <Icon size={14} /> {label}
            </button>
          ))}
        </div>,
        document.body,
      )}
    </section>
  )
}
