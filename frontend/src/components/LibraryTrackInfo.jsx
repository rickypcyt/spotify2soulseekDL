import { FolderInput, ImagePlus, Music, Pause, Play, Trash2, X } from 'lucide-react'
import { useState } from 'react'
import { FONT_MONO, formatSize, isPlayableFile } from '../constants'
import { usePlayerState } from '../player/usePlayer'
import { displayTitle, formatClock, keyOfFile, labelForKey, playlistOf } from '../utils/libraryView'
import CoverLightbox from './CoverLightbox'
import LibraryAudioCard from './LibraryAudioCard'

function Chip({ children }) {
  return <span className="rounded-md border border-[#2C303D] px-2 py-0.5 text-xs text-[#8D93A6]" style={{ fontFamily: FONT_MONO }}>{children}</span>
}

/**
 * Panel derecho: portada grande, datos y acciones de la canción elegida.
 * Con varias seleccionadas, acciones en bloque.
 */
export default function LibraryTrackInfo({
  file,
  selectionCount = 0,
  coverUrl,
  metadata = {},
  sourceId,
  readOnly = false,
  cardProps = {},
  onOpenPlaylist,
  onMoveRequest,
  onDeleteRequest,
  onClearSelection,
  onClose,
}) {
  const player = usePlayerState()
  const [coverFailed, setCoverFailed] = useState(false)
  const [coverRefresh, setCoverRefresh] = useState(0)
  const [zoom, setZoom] = useState(false)

  if (selectionCount > 1) {
    return (
      <aside className="flex min-h-0 flex-col gap-4 overflow-y-auto rounded-xl border border-[#2C303D] bg-[#161822] p-5">
        <div className="flex items-start justify-between">
          <div>
            <p className="text-xs uppercase tracking-wide text-[#8D93A6]">Selección</p>
            <h3 className="mt-1 text-xl font-bold text-[#E9EAF0]">{selectionCount} canciones</h3>
          </div>
          {onClose && <button type="button" onClick={onClose} aria-label="Cerrar" className="btn-icon !p-1 text-[#8D93A6] hover:text-[#E9EAF0]"><X size={18} /></button>}
        </div>
        <p className="text-sm text-[#8D93A6]">Arrástralas a una playlist de la izquierda o usa las acciones.</p>
        {!readOnly && (
          <div className="grid gap-2">
            <button type="button" onClick={onMoveRequest} className="flex items-center justify-center gap-2 rounded-lg bg-[#FFFFFF] px-4 py-2.5 text-sm font-medium text-[#161822] hover:bg-[#E9EAF0]">
              <FolderInput size={16} /> Mover a…
            </button>
            <button type="button" onClick={onDeleteRequest} className="flex items-center justify-center gap-2 rounded-lg border border-[#2C303D] px-4 py-2.5 text-sm text-[#E9EAF0] hover:border-red-400/60 hover:text-red-300">
              <Trash2 size={16} /> Borrar
            </button>
          </div>
        )}
        <button type="button" onClick={onClearSelection} className="rounded-lg px-4 py-2 text-sm text-[#8D93A6] transition-colors hover:bg-[#2C303D] hover:text-[#E9EAF0]">Quitar selección (Esc)</button>
      </aside>
    )
  }

  if (!file) {
    return (
      <aside className="flex min-h-0 flex-col items-center justify-center gap-3 rounded-xl border border-[#2C303D] bg-[#161822] p-6 text-center text-sm text-[#8D93A6]">
        <Music size={32} className="text-[#565C6E]" />
        Elige una canción para ver su portada y sus datos.
      </aside>
    )
  }

  const title = displayTitle(file, metadata)
  const artist = metadata.artists?.trim() || 'Artista desconocido'
  const coverSrc = coverUrl ? `${coverUrl}${coverUrl.includes('?') ? '&' : '?'}v=${coverRefresh}` : ''
  const hasCover = Boolean(coverUrl) && !coverFailed
  const canAddCover = !readOnly && Boolean(cardProps.coverSourceUrl || cardProps.onSearchCover)
  const isCurrent = player.now?.sourceId === sourceId && player.now?.path === file.path
  const playing = isCurrent && player.playing
  const canPlay = isPlayableFile(file)
  const extension = (file.name.split('.').pop() || '').toUpperCase()

  const addCover = async () => {
    if (cardProps.coverSourceUrl) await cardProps.onEmbedCover?.(file.path, cardProps.coverSourceUrl)
    else await cardProps.onSearchCover?.(file.path)
    setCoverFailed(false)
    setCoverRefresh(Date.now())
  }

  return (
    <aside className="flex min-h-0 flex-col overflow-y-auto rounded-xl border border-[#2C303D] bg-[#161822]">
      <div className="relative p-4">
        {onClose && (
          <button type="button" onClick={onClose} aria-label="Cerrar detalles" className="btn-icon absolute right-6 top-6 z-10 rounded-full bg-[#0B0D13]/70 !p-1.5 text-[#E9EAF0]">
            <X size={16} />
          </button>
        )}
        {hasCover ? (
          <button type="button" onClick={() => setZoom(true)} title="Ver portada más grande" className="group block w-full cursor-zoom-in overflow-hidden rounded-lg !p-0">
            <img
              key={coverSrc}
              src={coverSrc}
              alt={`Portada de ${title}`}
              onError={() => setCoverFailed(true)}
              className="aspect-square w-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
            />
          </button>
        ) : (
          <div className="flex aspect-square w-full flex-col items-center justify-center gap-3 rounded-lg border border-dashed border-[#2C303D] bg-[#0F1117] text-[#565C6E]">
            <Music size={44} strokeWidth={1.4} />
            {canAddCover && (
              <button type="button" onClick={addCover} className="flex items-center gap-1.5 rounded-lg bg-[#7FD8CC]/10 px-3 py-1.5 text-xs font-medium text-[#7FD8CC] hover:bg-[#7FD8CC]/20">
                <ImagePlus size={14} /> Añadir portada
              </button>
            )}
          </div>
        )}
      </div>

      <div className="flex flex-col gap-4 px-5 pb-5">
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <h3 className="break-words text-lg font-bold leading-snug text-[#E9EAF0] [overflow-wrap:anywhere]" title={file.path}>{title}</h3>
            <p className="mt-0.5 break-words text-sm text-[#8D93A6] [overflow-wrap:anywhere]">{artist}</p>
          </div>
          {canPlay && (
            <button
              type="button"
              onClick={() => (isCurrent ? player.actions.toggle() : player.actions.play(sourceId, playlistOf(file.path), file.path))}
              aria-label={playing ? 'Pausar' : 'Reproducir'}
              className="player-play flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition-transform hover:scale-105"
            >
              {playing ? <Pause size={18} fill="currentColor" strokeWidth={0} /> : <Play size={18} fill="currentColor" strokeWidth={0} className="translate-x-px" />}
            </button>
          )}
        </div>

        <div className="flex flex-wrap gap-1.5">
          <Chip>{extension}</Chip>
          {formatClock(file.duration) && <Chip>{formatClock(file.duration)}</Chip>}
          <Chip>{formatSize(file.size)}</Chip>
          {file.bitrate ? <Chip>{Math.round(file.bitrate / 1000)} kbps</Chip> : null}
          {cardProps.bpm ? <Chip>{Math.round(Number(cardProps.bpm))} BPM</Chip> : null}
        </div>

        <button
          type="button"
          onClick={() => onOpenPlaylist(keyOfFile(file.path))}
          className="btn-icon flex items-center gap-2 !p-0 text-left text-xs text-[#8D93A6] hover:text-[#E9EAF0]"
        >
          <span className="uppercase tracking-wide text-[#565C6E]">En</span>
          <span className="truncate underline-offset-2 hover:underline">{labelForKey(keyOfFile(file.path))}</span>
        </button>

        {!readOnly && (
          <div className="border-t border-[#2C303D] pt-4">
            <LibraryAudioCard
              key={file.path}
              file={file}
              coverUrl={coverUrl}
              metadata={metadata}
              formatSize={formatSize}
              showPlayer={false}
              compactActions
              {...cardProps}
            />
            <div className="mt-2 grid grid-cols-2 gap-2">
              <button type="button" onClick={onMoveRequest} className="flex items-center justify-center gap-2 rounded-lg border border-[#2C303D] px-3 py-2.5 text-sm text-[#E9EAF0] transition-colors hover:bg-[#2C303D]">
                <FolderInput size={15} /> Mover
              </button>
              <button type="button" onClick={onDeleteRequest} className="flex items-center justify-center gap-2 rounded-lg border border-[#2C303D] px-3 py-2.5 text-sm text-[#8D93A6] transition-colors hover:border-red-400/60 hover:text-red-300">
                <Trash2 size={15} /> Borrar
              </button>
            </div>
          </div>
        )}
        {readOnly && cardProps.onRevealFile === undefined && (
          <p className="text-xs text-[#565C6E]">Carpeta externa: solo lectura.</p>
        )}
      </div>

      <CoverLightbox
        open={zoom && hasCover}
        src={coverSrc}
        title={title}
        artist={artist}
        onClose={() => setZoom(false)}
        onReplace={canAddCover ? addCover : undefined}
      />
    </aside>
  )
}
