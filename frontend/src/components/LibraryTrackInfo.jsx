import { Bookmark, BookmarkCheck, Check, Copy, FolderInput, FolderOpen, ImagePlus, Music, Pause, Play, Trash2, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { requestJson } from '../api/client'
import { removeFolder, saveFolder, useSavedFolders } from '../hooks/useSavedFolders'
import { FILE_DRAG_TYPE, FONT_MONO, formatSize, isPlayableFile } from '../constants'
import { usePlayerState } from '../player/usePlayer'
import { TEMP_KEY, TEMP_PLAYLIST, displayTitle, formatClock, keyOfFile, labelForKey, playlistOf } from '../utils/libraryView'
import CoverLightbox from './CoverLightbox'
import FormatBadge from './FormatBadge'
import LibraryAudioCard from './LibraryAudioCard'

function Chip({ children }) {
  return <span className="rounded-md border border-line px-2 py-0.5 text-xs text-muted" style={{ fontFamily: FONT_MONO }}>{children}</span>
}

function formatSampleRate(hz) {
  if (!hz) return ''
  const khz = hz / 1000
  return `${Number.isInteger(khz) ? khz : khz.toFixed(1)} kHz`
}

function formatChannels(channels) {
  if (!channels) return ''
  if (channels === 1) return 'Mono'
  if (channels === 2) return 'Estéreo'
  return `${channels} canales`
}

function formatAdded(seconds) {
  if (!seconds) return ''
  const date = new Date(seconds * 1000)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: 'numeric' })
}

/** Ficha con lo que se sabe del archivo: tags y formato técnico. Solo filas con dato. */
function TrackDetails({ file, artist }) {
  const quality = [formatSampleRate(file.sample_rate), file.bits_per_sample ? `${file.bits_per_sample}-bit` : '', formatChannels(file.channels)]
    .filter(Boolean)
    .join(' · ')
  const rows = [
    ['Álbum', file.album],
    ['Artista del álbum', file.album_artist && file.album_artist !== artist ? file.album_artist : ''],
    ['Año', file.year],
    ['Género', file.genre],
    ['Pista', file.track_number ? (file.disc_number && file.disc_number !== '1' ? `${file.track_number} (disco ${file.disc_number})` : file.track_number) : ''],
    ['Sello', file.label],
    ['Calidad', quality],
    ['Códec', file.codec],
    ['ISRC', file.isrc],
    ['Añadida', formatAdded(file.created)],
  ].filter(([, value]) => value)
  if (!rows.length) return null
  return (
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 rounded-lg border border-line bg-sunken px-3.5 py-3 text-sm">
      {rows.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="text-dim">{label}</dt>
          <dd className="break-words text-fg [overflow-wrap:anywhere]" style={label === 'ISRC' ? { fontFamily: FONT_MONO } : undefined}>{value}</dd>
        </div>
      ))}
    </dl>
  )
}

/** De dónde salió el archivo en Soulseek (usuario y ruta remota), si se sabe. */
function SoulseekSource({ path }) {
  const [source, setSource] = useState(undefined) // undefined: cargando · null: sin dato
  const [copied, setCopied] = useState(false)
  const { folders: savedFolders } = useSavedFolders()

  useEffect(() => {
    let cancelled = false
    setSource(undefined)
    setCopied(false)
    requestJson(`/api/library/source?path=${encodeURIComponent(path)}`)
      .then((data) => { if (!cancelled) setSource(data?.source || null) })
      .catch(() => { if (!cancelled) setSource(null) })
    return () => { cancelled = true }
  }, [path])

  if (!source) return null
  const folder = source.remote_folder || ''
  const fileName = String(source.remote_path || '').split(/[\\/]/).pop()
  const folderLabel = folder.split(/[\\/]/).filter(Boolean).slice(-2).join(' / ')
  const target = { username: source.username, directory: folder }
  const saved = savedFolders.some((item) => item.username === source.username && item.directory === folder)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(source.remote_path)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch { /* sin portapapeles */ }
  }

  return (
    <div className="rounded-lg border border-line bg-sunken px-3.5 py-3 text-sm">
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <span className="text-xs uppercase tracking-wide text-dim">Origen en Soulseek</span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={copy}
            title="Copiar la ruta remota"
            aria-label="Copiar la ruta remota"
            className="btn-icon flex h-7 w-7 items-center justify-center rounded-md !p-0 text-muted hover:bg-line hover:text-fg"
          >
            {copied ? <Check size={14} className="text-emerald-400" /> : <Copy size={14} />}
          </button>
          {folder && (
            <button
              type="button"
              onClick={() => (saved ? removeFolder(target) : saveFolder({ ...target, name: folderLabel }))}
              aria-pressed={saved}
              title={saved ? 'Quitar de Carpetas guardadas' : 'Guardar esta carpeta en «Carpetas»'}
              className={`btn-icon flex h-7 w-7 items-center justify-center rounded-md !p-0 hover:bg-line ${saved ? 'text-accent' : 'text-muted hover:text-fg'}`}
            >
              {saved ? <BookmarkCheck size={14} /> : <Bookmark size={14} />}
            </button>
          )}
        </div>
      </div>
      <p className="text-fg">@{source.username}</p>
      {folder && (
        <p className="mt-1 break-words text-xs text-muted [overflow-wrap:anywhere]" style={{ fontFamily: FONT_MONO }} title={folder}>
          {folder}
        </p>
      )}
      {fileName && (
        <p className="mt-0.5 break-words text-xs text-dim [overflow-wrap:anywhere]" style={{ fontFamily: FONT_MONO }}>
          {fileName}
        </p>
      )}
      {source.downloaded_at && (
        <p className="mt-1.5 text-[11px] text-dim">Descargado {formatAdded(Date.parse(source.downloaded_at) / 1000) || source.downloaded_at}</p>
      )}
    </div>
  )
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
  temp = false, // archivo de Temporales: sin herramientas de biblioteca, solo guardar/borrar
}) {
  const player = usePlayerState()
  const [coverFailed, setCoverFailed] = useState(false)
  const [coverRefresh, setCoverRefresh] = useState(0)
  const [zoom, setZoom] = useState(false)

  if (selectionCount > 1) {
    return (
      <aside className="flex min-h-0 flex-col gap-4 overflow-y-auto rounded-xl border border-line bg-surface p-5">
        <div className="flex items-start justify-between">
          <div>
            <p className="text-xs uppercase tracking-wide text-muted">Selección</p>
            <h3 className="mt-1 text-xl font-bold text-fg">{selectionCount} canciones</h3>
          </div>
          {onClose && <button type="button" onClick={onClose} aria-label="Cerrar" className="btn-icon !p-1 text-muted hover:text-fg"><X size={18} /></button>}
        </div>
        <p className="text-sm text-muted">Arrástralas a una playlist de la izquierda o usa las acciones.</p>
        {!readOnly && (
          <div className="grid gap-2">
            <button type="button" onClick={onMoveRequest} className="flex items-center justify-center gap-2 rounded-lg bg-[#FFFFFF] px-4 py-2.5 text-sm font-medium text-surface hover:bg-fg">
              <FolderInput size={16} /> Mover a…
            </button>
            <button type="button" onClick={onDeleteRequest} className="flex items-center justify-center gap-2 rounded-lg border border-line px-4 py-2.5 text-sm text-fg hover:border-red-400/60 hover:text-red-300">
              <Trash2 size={16} /> Borrar
            </button>
          </div>
        )}
        <button type="button" onClick={onClearSelection} className="rounded-lg px-4 py-2 text-sm text-muted transition-colors hover:bg-line hover:text-fg">Quitar selección (Esc)</button>
      </aside>
    )
  }

  if (!file) {
    return (
      <aside className="flex min-h-0 flex-col items-center justify-center gap-3 rounded-xl border border-line bg-surface p-6 text-center text-sm text-muted">
        <Music size={32} className="text-dim" />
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
    <aside className="relative flex min-h-0 flex-col overflow-y-auto rounded-xl border border-line bg-surface md:flex-row md:overflow-hidden">
      {onClose && (
        <button type="button" onClick={onClose} aria-label="Cerrar detalles" className="btn-icon absolute right-6 top-6 z-10 rounded-full bg-sunken/70 !p-1.5 text-fg md:right-3 md:top-3">
          <X size={16} />
        </button>
      )}
      <div className="p-4 md:w-[340px] md:shrink-0 md:self-start md:p-5 md:pr-0">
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
          <div className="flex aspect-square w-full flex-col items-center justify-center gap-3 rounded-lg border border-dashed border-line bg-sunken text-dim">
            <Music size={44} strokeWidth={1.4} />
            {canAddCover && (
              <button type="button" onClick={addCover} className="flex items-center gap-1.5 rounded-lg bg-accent/10 px-3 py-1.5 text-xs font-medium text-accent hover:bg-accent/20">
                <ImagePlus size={14} /> Añadir portada
              </button>
            )}
          </div>
        )}
      </div>

      <div className="flex flex-col gap-4 px-5 pb-5 md:min-h-0 md:min-w-0 md:flex-1 md:overflow-y-auto md:pt-5">
        <div
          className={`flex items-start gap-3 ${onClose ? 'md:pr-8' : ''}`}
          draggable={!readOnly}
          onDragStart={(event) => {
            event.dataTransfer.effectAllowed = 'move'
            event.dataTransfer.setData(FILE_DRAG_TYPE, JSON.stringify({ dir: temp ? 'previews' : '', path: file.path, paths: [file.path] }))
            event.dataTransfer.setData('text/plain', file.path)
          }}
        >
          <div className="min-w-0 flex-1">
            <h3 className="break-words text-lg font-bold leading-snug text-fg [overflow-wrap:anywhere]" title={file.path}>{title}</h3>
            <p className="mt-0.5 break-words text-sm text-muted [overflow-wrap:anywhere]">{artist}</p>
          </div>
          {canPlay && (
            <button
              type="button"
              onClick={(e) => e.stopPropagation()}
              onClick={() => (isCurrent ? player.actions.toggle() : player.actions.play(sourceId, temp ? TEMP_PLAYLIST : playlistOf(file.path), file.path))}
              aria-label={playing ? 'Pausar' : 'Reproducir'}
              className="player-play flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition-transform hover:scale-105"
            >
              {playing ? <Pause size={18} fill="currentColor" strokeWidth={0} /> : <Play size={18} fill="currentColor" strokeWidth={0} className="translate-x-px" />}
            </button>
          )}
        </div>

        <div className="flex flex-wrap gap-1.5">
          {extension && <FormatBadge ext={extension} />}
          {formatClock(file.duration) && <Chip>{formatClock(file.duration)}</Chip>}
          <Chip>{formatSize(file.size)}</Chip>
          {file.bitrate ? <Chip>{Math.round(file.bitrate / 1000)} kbps</Chip> : null}
          {cardProps.bpm ? <Chip>{Math.round(Number(cardProps.bpm))} BPM</Chip> : null}
        </div>

        <TrackDetails file={file} artist={artist} />

        {!readOnly && !temp && <SoulseekSource path={file.path} />}

        <button
          type="button"
          onClick={() => onOpenPlaylist(temp ? TEMP_KEY : keyOfFile(file.path))}
          className="btn-icon flex items-center gap-2 !p-0 text-left text-xs text-muted hover:text-fg"
        >
          <span className="uppercase tracking-wide text-dim">En</span>
          <span className="truncate underline-offset-2 hover:underline">{labelForKey(temp ? TEMP_KEY : keyOfFile(file.path))}</span>
        </button>

        {!readOnly && temp && (
          <div className="grid gap-2 border-t border-line pt-4">
            <button type="button" onClick={onMoveRequest} className="flex items-center justify-center gap-2 rounded-lg bg-[#FFFFFF] px-4 py-2.5 text-sm font-medium text-surface hover:bg-fg">
              <FolderInput size={16} /> Guardar en playlist…
            </button>
            <div className="grid grid-cols-2 gap-2">
              {cardProps.onRevealFile && (
                <button type="button" onClick={() => cardProps.onRevealFile(file.path)} className="flex items-center justify-center gap-2 rounded-lg border border-line px-3 py-2.5 text-sm text-fg transition-colors hover:bg-line">
                  <FolderOpen size={15} /> Mostrar
                </button>
              )}
              <button type="button" onClick={onDeleteRequest} className={`flex items-center justify-center gap-2 rounded-lg border border-line px-3 py-2.5 text-sm text-muted transition-colors hover:border-red-400/60 hover:text-red-300 ${cardProps.onRevealFile ? '' : 'col-span-2'}`}>
                <Trash2 size={15} /> Borrar
              </button>
            </div>
            <p className="text-xs text-dim">Archivo temporal: arrástralo a una playlist de la izquierda para guardarlo.</p>
          </div>
        )}
        {!readOnly && !temp && (
          <div className="border-t border-line pt-4">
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
              <button type="button" onClick={onMoveRequest} className="flex items-center justify-center gap-2 rounded-lg border border-line px-3 py-2.5 text-sm text-fg transition-colors hover:bg-line">
                <FolderInput size={15} /> Mover
              </button>
              <button type="button" onClick={onDeleteRequest} className="flex items-center justify-center gap-2 rounded-lg border border-line px-3 py-2.5 text-sm text-muted transition-colors hover:border-red-400/60 hover:text-red-300">
                <Trash2 size={15} /> Borrar
              </button>
            </div>
          </div>
        )}
        {readOnly && cardProps.onRevealFile === undefined && (
          <p className="text-xs text-dim">Carpeta externa: solo lectura.</p>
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
