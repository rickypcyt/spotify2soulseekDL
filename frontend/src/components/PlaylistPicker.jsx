import { Check, ListMusic, LoaderCircle, Search, Users, X } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import HScroll from './HScroll'

const GROUPS = [
  ['all', 'Todas'],
  ['mine', 'Tuyas'],
  ['collaborative', 'Colaborativas'],
  ['followed', 'Seguidas'],
]

const GROUP_KEY = 'soulseek.playlistGroup'

function readStoredGroup() {
  try {
    const value = window.localStorage.getItem(GROUP_KEY)
    return GROUPS.some(([id]) => id === value) ? value : 'all'
  } catch {
    return 'all'
  }
}

const SORTS = [
  ['recent', 'Más recientes'],
  ['oldest', 'Más antiguas'],
  ['name', 'Nombre (A–Z)'],
  ['name-desc', 'Nombre (Z–A)'],
  ['tracks-desc', 'Más canciones'],
  ['tracks', 'Menos canciones'],
]

const SORT_KEY = 'soulseek.playlistSort'

function readStoredSort() {
  try {
    const value = window.localStorage.getItem(SORT_KEY)
    return SORTS.some(([id]) => id === value) ? value : 'recent'
  } catch {
    return 'recent'
  }
}

const byName = (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true })

function sortPlaylists(list, sort) {
  // Sin «position» (datos antiguos o demo) se usa el orden recibido.
  const withPosition = list.map((playlist, index) => [playlist, playlist.position ?? index])
  const tracks = (playlist) => (typeof playlist.track_count === 'number' ? playlist.track_count : -1)
  const compare = {
    recent: ([, a], [, b]) => a - b,
    oldest: ([, a], [, b]) => b - a,
    name: ([a], [b]) => byName(a, b),
    'name-desc': ([a], [b]) => byName(b, a),
    'tracks-desc': ([a], [b]) => tracks(b) - tracks(a) || byName(a, b),
    tracks: ([a], [b]) => tracks(a) - tracks(b) || byName(a, b),
  }[sort]
  return withPosition.sort(compare).map(([playlist]) => playlist)
}

const GROUP_HINTS = {
  all: 'Todas las playlists de tu biblioteca de Spotify.',
  mine: 'Las que creaste tú.',
  collaborative: 'Playlists compartidas que puedes editar.',
  followed: 'De otras personas, que sigues en tu biblioteca.',
}

// Más columnas a medida que hay ancho; las tarjetas son cuadradas.
const GRID_CLASSES =
  'grid grid-cols-2 gap-x-2 gap-y-4 sm:grid-cols-3 md:grid-cols-4 md:gap-x-3 md:gap-y-5 lg:grid-cols-5 xl:grid-cols-6'

export default function PlaylistPicker({ open, playlists = [], loading = false, onClose, onSelect }) {
  const [search, setSearch] = useState('')
  // Portadas que no cargaron: se muestra el icono en su lugar.
  const [brokenImages, setBrokenImages] = useState(() => new Set())
  const [group, setGroupState] = useState(readStoredGroup)
  // Selección múltiple: ids en el orden en que se marcaron.
  const [selected, setSelected] = useState([])
  const selecting = selected.length > 0

  useEffect(() => {
    if (open) setSelected([])
  }, [open])

  const toggleSelected = (playlist) => {
    setSelected((current) => (current.includes(playlist.id)
      ? current.filter((id) => id !== playlist.id)
      : [...current, playlist.id]))
  }

  const openSelected = () => {
    const byId = new Map(playlists.map((playlist) => [playlist.id, playlist]))
    const chosen = selected.map((id) => byId.get(id)).filter(Boolean)
    if (chosen.length) onSelect(chosen)
  }

  const setGroup = (value) => {
    setGroupState(value)
    try {
      window.localStorage.setItem(GROUP_KEY, value)
    } catch {
      // sin almacenamiento: el filtro solo dura esta sesión
    }
  }

  const [sort, setSortState] = useState(readStoredSort)

  const setSort = (value) => {
    setSortState(value)
    try {
      window.localStorage.setItem(SORT_KEY, value)
    } catch {
      // sin almacenamiento: el orden solo dura esta sesión
    }
  }

  useEffect(() => {
    if (!open) return undefined
    const onKey = (event) => {
      if (event.key !== 'Escape') return
      // Escape primero quita la selección; con nada marcado, cierra.
      if (selecting) setSelected([])
      else onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose, selecting])

  const counts = useMemo(() => {
    const result = { all: playlists.length, mine: 0, collaborative: 0, followed: 0 }
    playlists.forEach((playlist) => {
      if (playlist.kind in result) result[playlist.kind] += 1
    })
    return result
  }, [playlists])

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase()
    const matches = playlists.filter((playlist) => {
      if (group !== 'all' && playlist.kind !== group) return false
      return !query || playlist.name.toLowerCase().includes(query)
    })
    return sortPlaylists(matches, sort)
  }, [playlists, group, search, sort])

  if (!open) return null

  return createPortal(
    <div
      className="fixed inset-0 z-[300] flex items-end justify-center bg-[#000000]/70 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Tus playlists de Spotify"
        className="flex max-h-[95vh] w-full flex-col overflow-hidden rounded-t-2xl border border-line bg-surface shadow-[0_24px_64px_rgba(0,0,0,0.6)] sm:h-[92vh] sm:max-w-[min(96vw,1400px)] sm:rounded-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 px-5 pb-4 pt-5 md:px-6 lg:px-8 lg:pb-5 lg:pt-6">
          <div>
            <h2 className="text-lg font-semibold text-fg md:text-xl">Tus playlists de Spotify</h2>
            <p className="mt-1 text-sm text-muted">Elige una para cargarla y buscar sus canciones en Soulseek, o marca varias para abrirlas a la vez.</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="btn-icon flex h-9 w-9 shrink-0 items-center justify-center rounded-lg !p-0 text-muted transition-colors hover:bg-line hover:text-fg"
          >
            <X size={18} />
          </button>
        </div>

        {/* Fila 1: grupo y orden. Fila 2: búsqueda a todo el ancho. */}
        <div className="px-5 pb-4 md:px-6 lg:px-8 lg:pb-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <HScroll
              outerClassName="seg shrink"
              className="flex"
              role="tablist"
              aria-label="Tipo de playlist"
            >
              {GROUPS.map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  role="tab"
                  aria-selected={group === value}
                  title={GROUP_HINTS[value]}
                  onClick={() => setGroup(value)}
                  className="seg-tab flex flex-1 shrink-0 items-center justify-center gap-2 md:flex-none"
                >
                  {label}
                  <span
                    className={`rounded-full border px-2 py-px text-xs tabular-nums ${group === value ? 'border-accent/50 text-accent' : 'border-line-strong text-dim'}`}
                  >
                    {counts[value]}
                  </span>
                </button>
              ))}
            </HScroll>
            <select
              value={sort}
              onChange={(event) => setSort(event.target.value)}
              aria-label="Ordenar playlists"
              title="Ordenar playlists"
              className="shrink-0 rounded-xl border border-line bg-sunken px-3 py-2.5 text-sm text-fg outline-none transition-colors focus:border-accent/70"
            >
              {SORTS.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          <div className="mt-3 flex w-full items-center gap-2.5 rounded-xl border border-line bg-sunken px-4 py-2.5 transition-colors focus-within:border-accent/70">
            <Search size={16} className="shrink-0 text-dim" />
            <input
              autoFocus
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Buscar playlist…"
              className="input-bare min-w-0 flex-1 bg-transparent text-sm text-fg placeholder-dim outline-none"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                aria-label="Borrar búsqueda"
                className="btn-icon shrink-0 !p-0 text-dim hover:text-fg"
              >
                <X size={15} />
              </button>
            )}
          </div>
          <p className="mt-2 text-xs text-muted">
            {GROUP_HINTS[group]}
            {search.trim() && ` · ${filtered.length} resultado${filtered.length === 1 ? '' : 's'}`}
          </p>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto border-t border-line p-3 md:p-4 lg:p-6">
          {loading && (
            <p className="mb-3 flex items-center gap-2 text-xs text-muted">
              <LoaderCircle size={14} className="animate-spin text-accent" />
              {playlists.length === 0 ? 'Cargando tus playlists de Spotify…' : 'Actualizando la lista…'}
            </p>
          )}
          {loading && playlists.length === 0 && (
            <div className={GRID_CLASSES} aria-hidden="true">
              {Array.from({ length: 12 }, (_, index) => (
                <div key={index} className="animate-pulse">
                  <div className="aspect-square w-full rounded-xl bg-line" />
                  <div className="mt-3 h-3.5 w-3/4 rounded bg-line" />
                  <div className="mt-2 h-3 w-1/2 rounded bg-surface-2" />
                </div>
              ))}
            </div>
          )}
          <div className={GRID_CLASSES}>
            {filtered.map((playlist) => {
              const isSelected = selected.includes(playlist.id)
              return (
              <div key={playlist.id} className="group relative min-w-0">
              <button
                type="button"
                aria-pressed={selecting ? isSelected : undefined}
                onClick={(event) => {
                  // Con algo marcado (o Ctrl/⌘‑clic) el clic marca; si no, abre esa playlist.
                  if (selecting || event.ctrlKey || event.metaKey) toggleSelected(playlist)
                  else onSelect([playlist])
                }}
                className={`w-full min-w-0 rounded-xl p-1.5 text-left md:p-2 transition-colors hover:bg-surface-2 focus-visible:bg-surface-2 ${isSelected ? 'bg-accent/10 ring-2 ring-accent/70' : ''}`}
              >
                <div className="relative aspect-square w-full overflow-hidden rounded-xl bg-line shadow-[0_8px_20px_rgba(0,0,0,0.35)]">
                  {playlist.image && !brokenImages.has(playlist.id) ? (
                    <img
                      src={playlist.image}
                      alt={`Portada de ${playlist.name}`}
                      loading="lazy"
                      decoding="async"
                      onError={() => setBrokenImages((current) => new Set(current).add(playlist.id))}
                      className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
                    />
                  ) : (
                    <span className="flex h-full w-full items-center justify-center bg-gradient-to-br from-line to-surface text-accent">
                      <ListMusic size={48} strokeWidth={1.5} />
                    </span>
                  )}
                  {playlist.kind === 'collaborative' && (
                    <span className="absolute left-2 top-2 flex items-center gap-1 rounded-md bg-bg/85 px-2 py-1 text-[11px] font-medium text-accent">
                      <Users size={12} /> Colaborativa
                    </span>
                  )}
                </div>
                <p className="mt-2.5 line-clamp-2 break-words text-sm font-semibold leading-snug text-fg lg:mt-3 lg:text-base" title={playlist.name}>
                  {playlist.name}
                </p>
                <p className="mt-1 truncate text-xs text-muted lg:text-sm">
                  {[
                    playlist.owner && (playlist.kind === 'followed' ? `de ${playlist.owner}` : playlist.owner),
                    typeof playlist.track_count === 'number' && `${playlist.track_count} canciones`,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              </button>
              <button
                type="button"
                role="checkbox"
                aria-checked={isSelected}
                aria-label={`${isSelected ? 'Desmarcar' : 'Marcar'} ${playlist.name}`}
                title={isSelected ? 'Desmarcar' : 'Marcar para abrir varias'}
                onClick={() => toggleSelected(playlist)}
                className={`btn-icon absolute right-3 top-3 flex h-7 w-7 items-center justify-center rounded-full border-2 !p-0 shadow-[0_2px_8px_rgba(0,0,0,0.5)] transition-opacity md:right-4 md:top-4 ${
                  isSelected
                    ? 'border-accent bg-accent text-bg opacity-100'
                    : `border-fg/80 bg-bg/60 text-transparent hover:border-accent focus-visible:opacity-100 ${selecting ? 'opacity-100' : 'opacity-100 sm:opacity-0 sm:group-hover:opacity-100'}`
                }`}
              >
                <Check size={16} strokeWidth={3} />
              </button>
              </div>
              )
            })}
          </div>
          {filtered.length === 0 && !loading && (
            <p className="py-12 text-center text-sm text-muted">
              {search ? 'Ninguna playlist coincide con tu búsqueda.' : 'No hay playlists en este grupo.'}
            </p>
          )}
        </div>

        {selecting && (
          <div className="flex items-center justify-between gap-3 border-t border-line px-5 py-3 md:px-6 lg:px-8">
            <div className="flex min-w-0 items-center gap-3 text-sm">
              <span className="font-medium text-fg tabular-nums">
                {selected.length} seleccionada{selected.length === 1 ? '' : 's'}
              </span>
              <button
                type="button"
                onClick={() => setSelected([])}
                className="text-muted underline-offset-2 transition-colors hover:text-fg hover:underline"
              >
                Quitar selección
              </button>
            </div>
            <button
              type="button"
              onClick={openSelected}
              className="shrink-0 rounded-lg bg-accent px-5 py-2.5 text-sm font-semibold text-bg transition-opacity hover:opacity-90"
            >
              Abrir {selected.length === 1 ? 'playlist' : `${selected.length} playlists`}
            </button>
          </div>
        )}
      </div>
    </div>,
    document.body,
  )
}
