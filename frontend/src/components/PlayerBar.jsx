import {
  ChevronDown,
  ChevronUp,
  FolderInput,
  ListMusic,
  Music,
  Pause,
  Play,
  Shuffle,
  SkipBack,
  SkipForward,
  Trash2,
  Volume1,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { FILE_DRAG_TYPE, FONT_MONO } from '../constants'
import { request } from '../api/client'
import { toast } from 'react-toastify'
import useSeekDrag from '../hooks/useSeekDrag'
import { ROOT_PLAYLIST } from '../player/buildPlaylists'
import PlaylistSelectModal from './PlaylistSelectModal'
import { useConfirm } from './ConfirmDialog.jsx'
import { usePlayerState, usePlayerTime } from '../player/usePlayer'

const COLLAPSED_KEY = 'soulseek.player.collapsed'

function readCollapsed() {
  try {
    return window.localStorage.getItem(COLLAPSED_KEY) === '1'
  } catch {
    return false
  }
}

function formatTime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00'
  const total = Math.floor(seconds)
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}

function Cover({ item, size }) {
  const [failedUrl, setFailedUrl] = useState('')
  const failed = !item.coverUrl || failedUrl === item.coverUrl
  const box = { width: size, height: size, minWidth: size, minHeight: size, aspectRatio: '1 / 1' }
  return failed ? (
    <span className="flex shrink-0 items-center justify-center rounded-lg bg-line text-dim" style={box}>
      <Music size={Math.round(size * 0.4)} />
    </span>
  ) : (
    <img
      src={item.coverUrl}
      alt=""
      onError={() => setFailedUrl(item.coverUrl)}
      className="shrink-0 rounded-lg object-cover"
      style={box}
    />
  )
}

function IconButton({ title, onClick, disabled = false, active = false, size = 'md', className = '', children }) {
  const dimension = size === 'lg' ? 'h-11 w-11' : size === 'xl' ? 'h-10 w-10' : size === 'sm' ? 'h-8 w-8' : 'h-9 w-9'
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      aria-label={title}
      className={`btn-icon flex ${dimension} shrink-0 items-center justify-center rounded-full !p-0 transition-colors disabled:cursor-not-allowed disabled:opacity-30 ${
        active ? 'text-accent is-active' : 'text-fg hover:text-[#FFFFFF]'
      } ${className}`}
    >
      {children}
    </button>
  )
}

function PlayButton({ playing, onClick, size = 40 }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={playing ? 'Pausar' : 'Reproducir'}
      title={playing ? 'Pausar' : 'Reproducir'}
      className="player-play flex shrink-0 items-center justify-center rounded-full transition-transform hover:scale-105"
      style={{ width: size, height: size }}
    >
      {playing
        ? <Pause size={Math.round(size * 0.45)} fill="currentColor" strokeWidth={0} />
        : <Play size={Math.round(size * 0.45)} fill="currentColor" strokeWidth={0} className="translate-x-px" />}
    </button>
  )
}

function SeekBar({ currentTime, duration, onSeek, className = '' }) {
  const { shownTime, rangeProps } = useSeekDrag(currentTime, onSeek)
  const progress = duration ? Math.min(100, (shownTime / duration) * 100) : 0
  return (
    <div className={`flex w-full items-center gap-2 ${className}`}>
      <span className="w-10 shrink-0 text-right text-[11px] tabular-nums text-muted" style={{ fontFamily: FONT_MONO }}>
        {formatTime(shownTime)}
      </span>
      <input
        type="range"
        min={0}
        max={duration || 0}
        step={0.1}
        value={Math.min(shownTime, duration || 0)}
        disabled={!duration}
        {...rangeProps}
        aria-label="Posición de reproducción"
        className="player-range min-w-0 flex-1"
        style={{ '--fill': `${progress}%` }}
      />
      <span className="w-10 shrink-0 text-[11px] tabular-nums text-muted" style={{ fontFamily: FONT_MONO }}>
        {formatTime(duration)}
      </span>
    </div>
  )
}

/** Panel para cambiar de playlist y de canción sin salir del reproductor. */
function QueuePanel({ player, onClose, className }) {
  const { now, item, sources, actions } = player
  const playlists = sources[now.sourceId] || []
  const [browsing, setBrowsing] = useState(now.playlist)
  const selected = playlists.find((entry) => entry.name === browsing) || playlists.find((entry) => entry.name === now.playlist)
  const items = selected?.items || []
  // Solo la biblioteca local se puede reorganizar; las carpetas externas son de solo lectura.
  const isLibrary = now.sourceId === 'library'
  const [dropTarget, setDropTarget] = useState(null)
  const dropProps = (entry) => {
    if (!isLibrary) return {}
    const folder = entry.name === ROOT_PLAYLIST ? '' : entry.name
    return {
      onDragOver: (event) => {
        if (!Array.from(event.dataTransfer?.types || []).includes(FILE_DRAG_TYPE)) return
        event.preventDefault()
        event.dataTransfer.dropEffect = 'move'
        setDropTarget(entry.name)
      },
      onDragLeave: (event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setDropTarget(null)
      },
      onDrop: (event) => {
        if (!Array.from(event.dataTransfer?.types || []).includes(FILE_DRAG_TYPE)) return
        event.preventDefault()
        setDropTarget(null)
        try {
          const source = JSON.parse(event.dataTransfer.getData(FILE_DRAG_TYPE))
          if (source?.path && source.dir === 'downloads') actions.moveFile(now.sourceId, source.path, folder)
        } catch {
          // dato de arrastre no válido: se ignora
        }
      },
    }
  }

  useEffect(() => {
    const onKey = (event) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div
      role="dialog"
      aria-label="Elegir playlist y canción"
      className={`flex h-auto max-h-[calc(100dvh-7rem)] flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-[0_18px_48px_rgba(0,0,0,0.55)] ${className}`}
    >
      <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-3.5">
        <div className="min-w-0">
          <p className="text-xs uppercase tracking-[0.12em] text-muted">Reproduciendo desde</p>
          <p className="truncate text-sm font-semibold text-fg">{now.playlist}</p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Cerrar"
          className="btn-icon flex h-9 w-9 shrink-0 items-center justify-center rounded-lg !p-0 text-muted hover:text-fg"
        >
          <X size={18} />
        </button>
      </div>

      <div className="flex min-h-0 flex-1 flex-col sm:flex-row">
        {/* Playlists */}
        <div className="shrink-0 border-b border-line sm:w-72 sm:border-b-0 sm:border-r">
          <div className="p-2 sm:hidden">
            <select
              value={selected?.name || ''}
              onChange={(event) => setBrowsing(event.target.value)}
              aria-label="Playlist"
              className="w-full rounded-lg bg-sunken px-3 py-2.5 text-sm text-fg"
            >
              {playlists.map((entry) => (
                <option key={entry.name} value={entry.name}>{entry.name} ({entry.items.length})</option>
              ))}
            </select>
          </div>
          <ul className="hidden max-h-full flex-col gap-1 overflow-y-auto p-2 sm:flex">
            {playlists.map((entry) => {
              const active = entry.name === selected?.name
              const playingFrom = entry.name === now.playlist
              return (
                <li key={entry.name}>
                  <button
                    type="button"
                    {...dropProps(entry)}
                    onClick={() => setBrowsing(entry.name)}
                    aria-current={active ? 'true' : undefined}
                    className={`flex w-full items-start gap-2.5 rounded-lg px-3 py-2.5 text-left text-sm transition-colors ${
                      dropTarget === entry.name ? '!bg-accent/20 text-fg ring-2 ring-accent/70' : active ? '!bg-line text-fg' : 'text-muted hover:text-fg'
                    }`}
                  >
                    <ListMusic size={15} className={playingFrom ? 'shrink-0 text-accent' : 'shrink-0'} />
                    <span className="min-w-0 flex-1 break-words leading-snug [overflow-wrap:anywhere]">{entry.name}</span>
                    <span className="shrink-0 text-xs text-dim" style={{ fontFamily: FONT_MONO }}>{entry.items.length}</span>
                  </button>
                </li>
              )
            })}
          </ul>
        </div>

        {/* Canciones de la playlist elegida */}
        <div className="min-h-0 flex-1 overflow-y-auto p-2">
          {items.length > 0 && (
            <button
              type="button"
              onClick={() => actions.play(now.sourceId, selected.name, items[0].path)}
              className="mb-1.5 flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm font-medium text-accent transition-colors hover:bg-accent/10"
            >
              <Play size={14} fill="currentColor" strokeWidth={0} />
              Reproducir «{selected.name}» desde el inicio
            </button>
          )}
          <ul className="flex flex-col gap-1.5">
            {items.map((entry, position) => {
              const current = selected?.name === now.playlist && entry.path === item.path
              return (
                <li key={entry.path}>
                  <button
                    type="button"
                    onClick={() => actions.play(now.sourceId, selected.name, entry.path)}
                    draggable={isLibrary}
                    onDragStart={(event) => {
                      if (!isLibrary) return
                      event.dataTransfer.effectAllowed = 'move'
                      event.dataTransfer.setData(FILE_DRAG_TYPE, JSON.stringify({ dir: 'downloads', path: entry.path }))
                    }}
                    title={isLibrary ? 'Clic para reproducir · arrastra a una playlist para moverla' : 'Clic para reproducir'}
                    className={`flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left transition-colors ${
                      current ? 'bg-accent/10' : 'hover:bg-surface-2'
                    }`}
                  >
                    <span className="flex w-5 shrink-0 justify-center text-xs text-dim" style={{ fontFamily: FONT_MONO }}>
                      {current ? <Volume2 size={14} className="text-accent" /> : position + 1}
                    </span>
                    <Cover item={entry} size={36} />
                    <span className="min-w-0 flex-1">
                      <span className={`block truncate text-sm font-medium ${current ? 'text-accent' : 'text-fg'}`}>{entry.title}</span>
                      <span className="block truncate text-xs text-muted">{entry.artist || 'Artista desconocido'}</span>
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
          {items.length === 0 && <p className="px-3 py-8 text-center text-sm text-muted">Esta playlist no tiene canciones.</p>}
        </div>
      </div>
    </div>
  )
}

/**
 * Barra de reproducción global. Expandida: barra inferior tipo Spotify. Colapsada:
 * tarjeta compacta con portada y título arriba y los botones debajo.
 */
function usePlayerHeightVar(ref, visible) {
  useEffect(() => {
    const root = document.documentElement
    const element = ref.current
    if (!visible || !element) {
      root.style.setProperty('--player-h', '0px')
      return undefined
    }
    const update = () => root.style.setProperty('--player-h', `${element.offsetHeight}px`)
    update()
    const observer = new ResizeObserver(update)
    observer.observe(element)
    return () => {
      observer.disconnect()
      root.style.setProperty('--player-h', '0px')
    }
  }, [ref, visible])
}

export default function PlayerBar() {
  const player = usePlayerState()
  const { currentTime, duration } = usePlayerTime()
  const [collapsed, setCollapsedState] = useState(readCollapsed)
  const [queueOpen, setQueueOpen] = useState(false)
  const [moveOpen, setMoveOpen] = useState(false)
  const confirm = useConfirm()
  const barRef = useRef(null)
  const { now, item, playing, volume, muted, shuffle, hasPrev, hasNext, actions } = player

  const setCollapsed = (value) => {
    setCollapsedState(value)
    try {
      window.localStorage.setItem(COLLAPSED_KEY, value ? '1' : '0')
    } catch {
      // sin almacenamiento: la preferencia solo dura esta sesión
    }
  }

  // Altura de la barra en --player-h: las vistas fijas (biblioteca) le dejan ese espacio.
  usePlayerHeightVar(barRef, Boolean(now && item) && !collapsed)

  if (!now || !item) return null

  const effectiveVolume = muted ? 0 : volume
  const VolumeIcon = effectiveVolume === 0 ? VolumeX : effectiveVolume < 0.5 ? Volume1 : Volume2
  const progress = duration ? Math.min(100, (currentTime / duration) * 100) : 0

  // Botones laterales del transporte: misma diagonal que el play, con sombreado circular.
  const sideBtn = 'player-side'
  // «Mover» y «borrar» solo aplican a archivos de la biblioteca local.
  const canMove = now.sourceId === 'library'
  const libraryPlaylistNames = canMove ? (player.sources?.library || []).map((entry) => entry.name) : []

  // Borra la canción que suena y encadena la siguiente antes de eliminar el archivo.
  const deleteCurrent = async () => {
    if (!await confirm(`¿Borrar «${item.title}» de la biblioteca?`, { title: 'Borrar', confirmLabel: 'Borrar' })) return
    const queue = player.queue || []
    const currentIndex = queue.findIndex((entry) => entry.path === now.path)
    const target = queue[currentIndex + 1]
    if (target) actions.play(now.sourceId, now.playlist, target.path)
    else actions.stop()
    try {
      const response = await request('/api/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: now.path, dir: 'downloads' }),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok || data.error) throw new Error(data.error || 'No se pudo borrar')
      toast.success('Archivo eliminado')
    } catch (err) {
      toast.error('No se pudo borrar: ' + err.message)
    }
  }
  const moveModal = (
    <PlaylistSelectModal
      open={moveOpen}
      playlists={libraryPlaylistNames}
      title="Mover a playlist"
      subtitle={item.title}
      allowEmpty={false}
      allowCreate
      onClose={() => setMoveOpen(false)}
      onSelect={(name) => {
        setMoveOpen(false)
        if (name) actions.moveFile(now.sourceId, now.path, name === ROOT_PLAYLIST ? '' : name)
      }}
    />
  )
  // compact: tamaños de la barra inferior (estilo Spotify); si no, los de la tarjeta colapsada.
  const renderTransport = (compact) => {
    const btnSize = compact ? 'sm' : 'xl'
    const icon = compact ? 16 : 18
    const skipIcon = compact ? 17 : 20
    return (
      <>
        {canMove && (
          <IconButton title="Borrar esta canción" onClick={deleteCurrent} size={btnSize} className={sideBtn}>
            <Trash2 size={icon} />
          </IconButton>
        )}
        <IconButton
          title={shuffle ? 'Aleatorio activado' : 'Aleatorio desactivado'}
          onClick={actions.toggleShuffle}
          active={shuffle}
          size={btnSize}
          className={sideBtn}
        >
          <Shuffle size={icon} />
        </IconButton>
        <IconButton title="Anterior" onClick={actions.prev} disabled={!hasPrev && currentTime <= 3} size={btnSize} className={sideBtn}>
          <SkipBack size={skipIcon} />
        </IconButton>
        <PlayButton playing={playing} onClick={actions.toggle} size={compact ? 34 : 44} />
        <IconButton title="Siguiente" onClick={actions.next} disabled={!hasNext} size={btnSize} className={sideBtn}>
          <SkipForward size={skipIcon} />
        </IconButton>
        {canMove && (
          <IconButton title="Mover a otra playlist" onClick={() => setMoveOpen(true)} size={btnSize} className={sideBtn}>
            <FolderInput size={icon} />
          </IconButton>
        )}
      </>
    )
  }

  const queueButton = (
    <IconButton title="Elegir playlist y canción" onClick={() => setQueueOpen((open) => !open)} active={queueOpen} size={collapsed ? 'md' : 'sm'}>
      <ListMusic size={collapsed ? 19 : 17} />
    </IconButton>
  )

  // ---- Colapsada: portada y título arriba, botones debajo ----
  if (collapsed) {
    return (
      <>
        {queueOpen && (
          <QueuePanel player={player} onClose={() => setQueueOpen(false)} className="fixed bottom-[13.5rem] right-4 z-40 w-[min(94vw,640px)]" />
        )}
        <div className="fixed bottom-4 right-4 z-40 w-[min(94vw,340px)] overflow-hidden rounded-2xl border border-line bg-surface/95 shadow-[0_18px_48px_rgba(0,0,0,0.55)] backdrop-blur">
          <div className="flex items-center gap-3 p-3.5">
            <Cover item={item} size={64} />
            <div className="min-w-0 flex-1">
              <p className="line-clamp-2 break-words text-sm font-semibold leading-snug text-fg" title={item.title}>{item.title}</p>
              <p className="mt-0.5 truncate text-xs text-muted">{item.artist || 'Artista desconocido'}</p>
              <p className="mt-0.5 truncate text-xs text-accent" title={now.playlist}>{now.playlist}</p>
            </div>
          </div>
          <div className="h-[3px] w-full bg-line" aria-hidden="true">
            <div className="h-full bg-accent" style={{ width: `${progress}%` }} />
          </div>
          <div className="flex items-center justify-between px-3 py-2.5">
            {queueButton}
            {renderTransport(false)}
            {moveModal}
            <IconButton title="Expandir reproductor" onClick={() => setCollapsed(false)}>
              <ChevronUp size={19} />
            </IconButton>
            <IconButton title="Cerrar reproductor" onClick={actions.stop}>
              <X size={18} />
            </IconButton>
          </div>
        </div>
      </>
    )
  }

  // ---- Expandida: barra inferior ----
  return (
    <>
      {queueOpen && (
        <QueuePanel player={player} onClose={() => setQueueOpen(false)} className="fixed bottom-[calc(var(--player-h,4.5rem)+0.75rem)] right-4 z-40 w-[min(94vw,620px)]" />
      )}
      {moveModal}
      <div ref={barRef} className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-surface/95 backdrop-blur">
        {/* Móvil: hilo de progreso arriba, como el mini‑reproductor de Spotify */}
        <div className="h-[2px] w-full bg-line md:hidden" aria-hidden="true">
          <div className="h-full bg-accent" style={{ width: `${progress}%` }} />
        </div>
        <div className="mx-auto flex w-full max-w-[1800px] items-center gap-3 px-3 py-2 md:grid md:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)_minmax(0,1fr)] md:gap-x-6 md:px-4 md:py-2">
          {/* Canción */}
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <span className="shrink-0 md:hidden"><Cover item={item} size={42} /></span>
            <span className="hidden shrink-0 md:block"><Cover item={item} size={52} /></span>
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold leading-tight text-fg" title={item.title}>{item.title}</p>
              <p className="truncate text-xs leading-tight text-muted">{item.artist || 'Artista desconocido'}</p>
              <button
                type="button"
                onClick={() => setQueueOpen((open) => !open)}
                title="Cambiar de playlist"
                className="btn-icon mt-0.5 hidden max-w-full items-center gap-1.5 !p-0 text-[11px] leading-tight text-accent hover:underline md:flex"
              >
                <ListMusic size={11} className="shrink-0" />
                <span className="truncate">{now.playlist}</span>
              </button>
            </div>
          </div>

          {/* Móvil: solo play y siguiente */}
          <div className="flex shrink-0 items-center gap-1 md:hidden">
            <PlayButton playing={playing} onClick={actions.toggle} size={34} />
            <IconButton title="Siguiente" onClick={actions.next} disabled={!hasNext} size="sm">
              <SkipForward size={18} fill="currentColor" />
            </IconButton>
          </div>

          {/* Controles + progreso */}
          <div className="hidden min-w-0 flex-col items-center gap-1 md:flex">
            <div className="flex items-center gap-2">{renderTransport(true)}</div>
            <SeekBar currentTime={currentTime} duration={duration} onSeek={actions.seek} className="max-w-2xl" />
          </div>

          {/* Volumen y ventana */}
          <div className="flex shrink-0 items-center justify-end gap-0.5 md:gap-1">
            {queueButton}
            <div className="hidden items-center gap-1 lg:flex">
              <IconButton title={effectiveVolume === 0 ? 'Activar sonido' : 'Silenciar'} onClick={actions.toggleMute} size="sm">
                <VolumeIcon size={17} />
              </IconButton>
              <input
                type="range"
                min={0}
                max={1}
                step={0.02}
                value={effectiveVolume}
                onChange={(event) => actions.setVolume(Number(event.target.value))}
                aria-label="Volumen"
                className="player-range w-24"
                style={{ '--fill': `${effectiveVolume * 100}%` }}
              />
            </div>
            <IconButton title="Colapsar reproductor" onClick={() => setCollapsed(true)} size="sm">
              <ChevronDown size={18} />
            </IconButton>
            <IconButton title="Cerrar reproductor" onClick={actions.stop} size="sm">
              <X size={17} />
            </IconButton>
          </div>
        </div>
      </div>
    </>
  )
}
