import { memo, useEffect, useRef, useState } from 'react'
import { Check, CheckCircle2, ChevronDown, ChevronUp, Clock3, Cloud, Copy, Disc, Download, Eye, EyeOff, FolderOpen, RotateCcw, Search, Youtube } from 'lucide-react'
import { Chip } from './ui'
import SearchResults from './SearchResults'
import SpotifyEmbed from './SpotifyEmbed'
import AudioPlayer from './AudioPlayer'
import FormatBadge from './FormatBadge'
import { FONT_MONO, formatDuration } from '../constants'
import { SOURCE_LABELS } from '../utils/externalPlaylist'
import { externalJobs, isExternalJobActive } from '../utils/externalJobs'

/** «A, B» → ["A", "B"]. Los CSV viejos (artistas unidos con espacio) quedan como uno solo. */
function splitArtists(artists) {
  return String(artists || '').split(',').map((name) => name.trim()).filter(Boolean)
}

/** Texto que, al clic, abre una búsqueda de ``query`` en la sección Soulseek. */
function SoulseekSearchLink({ query, label = 'artista', onSearch }) {
  return (
    <button
      type="button"
      onClick={(event) => {
        event.stopPropagation()
        onSearch(query)
      }}
      title={`Buscar ${label} «${query}» en Soulseek`}
      className="group/search inline-flex max-w-full items-center gap-1 rounded text-left transition-colors hover:text-accent focus-visible:text-accent"
    >
      <span className="truncate underline-offset-2 group-hover/search:underline">{query}</span>
      <Search size={11} className="shrink-0 text-muted" aria-hidden="true" />
    </button>
  )
}

/** Canción ya descargada: carpeta donde está y un reproductor del archivo. */
function DownloadedFile({ path, streamUrl, onReveal, manual, onUnmark }) {
  if (!path) {
    return (
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line bg-sunken px-4 py-3">
        <span className="flex items-center gap-2 text-sm text-muted">
          <CheckCircle2 size={15} className="shrink-0 text-accent" />
          {manual ? 'Marcada como descargada · no se encontró el archivo en tu biblioteca' : 'Descargada · no se encontró el archivo en tu biblioteca'}
        </span>
        {manual && (
          <button
            type="button"
            onClick={onUnmark}
            className="flex items-center gap-2 rounded-lg border border-line px-3 py-1.5 text-sm text-muted transition-colors hover:border-line-strong hover:text-fg"
          >
            <RotateCcw size={14} /> Quitar marca
          </button>
        )}
      </div>
    )
  }
  const parts = path.split('/').filter(Boolean)
  const fileName = parts.pop() || path
  const folder = parts.length ? parts.join(' / ') : 'Descargas'
  return (
    <div className="mt-4 rounded-lg border border-line bg-sunken p-3">
      <div className="flex min-w-0 items-center gap-2">
        <FormatBadge ext={fileName} size="sm" className="shrink-0" />
        <p className="min-w-0 flex-1 truncate text-sm text-fg" title={fileName}>{fileName.replace(/\.[a-z0-9]{2,5}$/i, '')}</p>
      </div>
      <button
        type="button"
        onClick={onReveal || undefined}
        disabled={!onReveal}
        title={onReveal ? `Abrir en el explorador: ${path}` : path}
        className="btn-icon mt-1.5 flex max-w-full items-center gap-1.5 !p-0 text-left text-xs text-muted transition-colors hover:text-accent disabled:cursor-default disabled:hover:text-muted"
        style={{ fontFamily: FONT_MONO }}
      >
        <FolderOpen size={13} className="shrink-0" />
        <span className="truncate">{folder}</span>
      </button>
      <AudioPlayer src={streamUrl} preload="none" className="mt-2.5" />
    </div>
  )
}

// memo: durante una búsqueda masiva solo se repinta la tarjeta cuyos datos cambian.
// Las funciones que recibe son estables (TrackList las envuelve).
function TrackCard({
  track,
  index,
  localPlaylists,
  formatFilters,
  minBitrate,
  libraryNames,
  selected,
  onToggleSelect,
  picks,
  onTogglePick,
  actualDownloaded,
  manuallyDownloaded,
  onToggleManualDownloaded,
  ignored,
  onToggleIgnored,
  trackDownloads,
  justDownloaded = false, // su descarga acaba de pasar a 'completado' en vivo: borde parpadeando
  onDismissJustDownloaded,
  downloadedPath,   // ruta (relativa a Descargas) del archivo ya descargado, si se encontró
  onRevealFile,
  spotifyTrackId,
  search,
  expandedSearches,
  onToggleExpandedSearch,
  collapsedSearches,
  onToggleCollapsedSearch,
  onUpdateQuery,
  onCopy,
  onSearchTrack,
  pickMode,
  formatPref,
  previews,
  onStartPreview,
  onSavePreview,
  quickSaveLabel,
  onQuickSavePreview,
  onDiscardPreview,
  onCancelPreview,
  onSaveSpotifyPreview,
  storedFileStreamUrl,
  storedFileUrl,
  onCancelDownload,
  onEmbedCover,
  onRefreshSearch,
  onCancelSearch,
  embedOpen,
  onToggleEmbed,
  onSearchSoulseek,
  onSearchExternal,  // ('youtube' | 'soundcloud' | 'bandcamp', texto) => abre la búsqueda en esa sección
  externalJob,       // descarga con yt-dlp de esta canción, si la hay
  onDownloadDirect,  // (índice) => bajarla de su origen (YouTube/SoundCloud) con yt-dlp
  layout = 'card',  // 'search': búsqueda directa en Soulseek, solo la búsqueda y la lista de resultados
}) {
  const t = track
  const i = index
  const downloaded = actualDownloaded || manuallyDownloaded || trackDownloads.some((download) => download.state === 'completado')
  const localCoverUrl = trackDownloads.find((download) => download.state === 'completado' && download.coverUrl)?.coverUrl
  const filePath = downloadedPath || trackDownloads.find((download) => download.state === 'completado' && download.path)?.path || null

  // Preview de Soulseek aún en transferencia en los resultados de este
  // track: no debe cortarse cuando la descarga del track termina. Mismo
  // criterio que TrackList: un preview completado no retiene la tarjeta.
  const hasActivePreview = Boolean(
    search && (search.raw?.results || []).some((res) => {
      const preview = previews[`${res.username}|${res.filename}`]
      return preview && ['encolando', 'descargando'].includes(preview.state)
    })
  )

  const jobActive = Boolean(externalJob && isExternalJobActive(externalJob))
  const hasDownloading = externalJob?.status === 'running' || trackDownloads.some((download) => download.state === 'descargando')
  const hasQueued = externalJob?.status === 'queued' || trackDownloads.some((download) => download.state === 'encolando')
  const isSearching = Boolean(search && !search.raw?.isComplete)
  const hasNoResults = Boolean(search?.raw?.isComplete && (search?.raw?.results || []).length === 0)

  const borderClass = downloaded
    ? 'border-muted/60'
    : hasDownloading
      ? 'border-emerald-400/60'
      : hasQueued
        ? 'border-blue-400/60'
        : hasNoResults
          ? 'border-red-400/60'
          : isSearching
            ? 'border-amber-400/60'
            : 'border-line'

  const [folded, setFolded] = useState(false)
  // Búsqueda terminada sin resultados: se pliega sola (una vez por búsqueda;
  // si la despliegas, se queda abierta) y la fila ofrece YouTube y SoundCloud.
  const noResultsSearchId = hasNoResults && layout !== 'search' ? search.searchId : null
  useEffect(() => {
    if (noResultsSearchId) setFolded(true)
  }, [noResultsSearchId])
  const externalQuery = t.search_query || [t.artists, t.track_name].filter(Boolean).join(' ')
  const externalButtons = (compact) => onSearchExternal && (
    <>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation()
          onSearchExternal('youtube', externalQuery)
        }}
        title="Buscar en YouTube"
        aria-label="Buscar en YouTube"
        className={`flex shrink-0 items-center gap-1.5 rounded-lg border border-line text-muted transition-colors hover:border-red-400/60 hover:text-red-300 ${compact ? 'px-2 py-1 text-xs' : 'px-3 py-2.5'}`}
      >
        <Youtube size={compact ? 14 : 16} />
        {compact && <span className="hidden sm:inline">YouTube</span>}
      </button>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation()
          onSearchExternal('soundcloud', externalQuery)
        }}
        title="Buscar en SoundCloud"
        aria-label="Buscar en SoundCloud"
        className={`flex shrink-0 items-center gap-1.5 rounded-lg border border-line text-muted transition-colors hover:border-orange-400/60 hover:text-orange-300 ${compact ? 'px-2 py-1 text-xs' : 'px-3 py-2.5'}`}
      >
        <Cloud size={compact ? 14 : 16} />
        {compact && <span className="hidden sm:inline">SoundCloud</span>}
      </button>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation()
          onSearchExternal('bandcamp', externalQuery)
        }}
        title="Buscar en Bandcamp"
        aria-label="Buscar en Bandcamp"
        className={`flex shrink-0 items-center gap-1.5 rounded-lg border border-line text-muted transition-colors hover:border-sky-400/60 hover:text-sky-300 ${compact ? 'px-2 py-1 text-xs' : 'px-3 py-2.5'}`}
      >
        <Disc size={compact ? 14 : 16} />
        {compact && <span className="hidden sm:inline">Bandcamp</span>}
      </button>
    </>
  )

  const statusLabel = downloaded
    ? 'descargada'
    : hasDownloading
      ? 'descargando'
      : hasQueued
        ? 'en cola'
        : hasNoResults
          ? 'sin resultados'
          : isSearching
            ? 'buscando…'
            : ignored
              ? 'ignorada'
              : null

  const selectButton = (compact) => (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation()
        onToggleSelect(i)
      }}
      aria-pressed={selected}
      aria-label={selected ? 'Quitar de la selección' : 'Seleccionar pista'}
      title={selected ? 'Quitar de la selección' : 'Seleccionar pista'}
      className={`track-select${compact ? ' is-compact' : ''}`}
    >
      <Check size={compact ? 14 : 16} strokeWidth={3} />
    </button>
  )

  const foldButton = (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation()
        setFolded((v) => !v)
      }}
      aria-expanded={!folded}
      aria-label={folded ? 'Desplegar pista' : 'Plegar pista'}
      title={folded ? 'Desplegar pista' : 'Plegar pista'}
      className="track-fold"
    >
      {folded ? <ChevronDown size={18} strokeWidth={2} /> : <ChevronUp size={18} strokeWidth={2} />}
    </button>
  )

  // Brillo al terminar una descarga: lo decide TrackList (sobrevive a que la
  // tarjeta se remonte). Se quita al hacer clic en la tarjeta.
  const cardRef = useRef(null)
  const dismissGlow = justDownloaded ? () => onDismissJustDownloaded?.(index) : undefined

  const resultsProps = search && {
    search,
    pickMode,
    formatPref,
    expanded: expandedSearches.has(search.searchId),
    onToggleExpanded: onToggleExpandedSearch,
    collapsed: collapsedSearches.has(search.searchId),
    onToggleCollapsed: onToggleCollapsedSearch,
    trackDownloaded: downloaded,
    trackDownloads,
    trackSelected: selected,
    pickedKeys: picks,
    onTogglePick: (key, bestKey) => onTogglePick(i, key, bestKey),
    previews,
    localPlaylists,
    formatFilters,
    minBitrate,
    libraryNames,
    onStartPreview: (res, folderName, { asTrack = true } = {}) =>
      // Otros archivos de la carpeta (no esta canción): sin los datos de la pista.
      onStartPreview(res, asTrack ? i : undefined, folderName, i),
    onSavePreview,
    quickSaveLabel,
    onQuickSavePreview,
    onDiscardPreview,
    onCancelPreview,
    storedFileStreamUrl,
    storedFileUrl,
    onCancelDownload,
    onRefreshSearch,
    onCancelSearch,
  }

  const searchBar = (
    <div className="flex items-center gap-2.5">
      <input
        type="text"
        value={t.search_query}
        onChange={(e) => onUpdateQuery(i, e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            onSearchTrack(i, e.currentTarget.value)
          }
        }}
        placeholder="artista - canción para buscar en Soulseek"
        className="min-w-0 flex-1 rounded-lg border border-line bg-sunken px-3.5 py-2.5 text-sm text-fg placeholder-dim outline-none transition-colors focus:border-accent/70"
        style={{ fontFamily: FONT_MONO }}
      />
      <button
        onClick={() => onCopy(t.search_query)}
        title="Copiar búsqueda"
        className="flex shrink-0 items-center gap-2 rounded-lg border border-line px-3.5 py-2.5 text-sm text-muted transition-colors hover:border-line-strong hover:text-fg"
      >
        <Copy size={15} />
        <span className="hidden sm:inline">Copiar</span>
      </button>
      {externalButtons(false)}
      {t.source_url && !downloaded && (
        <button
          type="button"
          onClick={() => onDownloadDirect(i)}
          disabled={jobActive}
          title={`Bajar de ${SOURCE_LABELS[t.source]} con yt-dlp, en AIFF`}
          aria-label={`Bajar de ${SOURCE_LABELS[t.source]}`}
          className="flex shrink-0 items-center gap-2 rounded-lg border border-line px-3.5 py-2.5 text-sm text-fg transition-colors hover:bg-line disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Download size={15} />
          <span className="hidden 2xl:inline">{SOURCE_LABELS[t.source]}</span>
        </button>
      )}
      <button
        onClick={() => onSearchTrack(i, t.search_query)}
        className="flex shrink-0 items-center gap-2 rounded-lg bg-[#FFFFFF] px-4 py-2.5 text-sm font-medium text-surface transition-colors hover:bg-fg"
      >
        <Search size={15} />
        Buscar
      </button>
    </div>
  )

  const downloadChips = trackDownloads.length > 0 && (
    <div className="mt-2 flex flex-wrap gap-1.5">
      {trackDownloads.map((download) => (
        <span key={download.id}>
          {download.state === 'encolando' && <Chip tone="queued">encolando · {download.filename}</Chip>}
          {download.state === 'descargando' && (
            download.queued
              ? <Chip tone="queued">esperando a {download.username}…</Chip>
              : <Chip tone="active">descargando {Math.round(download.percent || 0)}% · {download.filename}</Chip>
          )}
          {download.state === 'reintentando' && <Chip tone="neutral">{download.error} · probando otra fuente</Chip>}
          {download.state === 'timeout' && <Chip tone="amber">sin respuesta · ninguna fuente funcionó</Chip>}
          {download.state === 'eliminado' && <Chip tone="neutral">eliminada al revisar</Chip>}
          {download.state === 'completado' && (
            <>
              <Chip tone="teal">descargado{download.path ? ` · ${download.path}` : ''}</Chip>
              {download.path && t.cover_url && (
                <button
                  type="button"
                  onClick={() => onEmbedCover(download, t)}
                  className="rounded border border-[#FFFFFF]/40 px-2 py-1 text-[11px] text-[#FFFFFF] transition-colors hover:bg-[#FFFFFF]/10"
                >
                  download cover
                </button>
              )}
            </>
          )}
          {download.state === 'cancelado' && <Chip tone="neutral">cancelado · {download.filename}</Chip>}
          {download.state === 'offline' && <Chip tone="amber">usuario offline · {download.filename}</Chip>}
          {download.state === 'no_disponible' && <Chip tone="amber">usuario no disponible · {download.filename}</Chip>}
          {download.state === 'error' && <Chip tone="coral">error · {download.error}</Chip>}
        </span>
      ))}
    </div>
  )

  const jobChip = externalJob && !downloaded && (jobActive || externalJob.status === 'error') && (
    <div className="mt-2 flex flex-wrap items-center gap-1.5">
      {externalJob.status === 'error' ? (
        <Chip tone="coral">error al bajar de {SOURCE_LABELS[externalJob.source]} · {String(externalJob.error).slice(0, 200)}</Chip>
      ) : (
        <>
          <Chip tone={externalJob.status === 'queued' ? 'queued' : 'active'}>
            {externalJob.status === 'queued'
              ? `en cola · ${SOURCE_LABELS[externalJob.source]}`
              : `bajando de ${SOURCE_LABELS[externalJob.source]} ${Math.round(externalJob.percent || 0)}%`}
          </Chip>
          <button
            type="button"
            onClick={() => externalJobs.cancel(externalJob.id)}
            className="rounded border border-line px-2 py-1 text-[11px] text-muted transition-colors hover:text-fg"
          >
            cancelar
          </button>
        </>
      )}
    </div>
  )

  // Búsqueda directa: sin portada ni marcas de pista; la lista de resultados ocupa todo.
  if (layout === 'search') {
    return (
      <div ref={cardRef} className="space-y-3">
        {searchBar}
        {downloadChips}
        {search ? <SearchResults {...resultsProps} variant="page" /> : (
          <p className="rounded-lg border border-dashed border-line px-3 py-6 text-center text-sm text-muted">
            Escribí qué buscar y pulsá «Buscar».
          </p>
        )}
      </div>
    )
  }

  if (folded) {
    return (
      <div
        ref={cardRef}
        className={`track-folded relative ${selected ? 'is-selected' : ''} ${justDownloaded ? 'just-downloaded border-emerald-400' : borderClass} ${ignored || (downloaded && !justDownloaded) ? 'opacity-60' : ''}`}
        onClick={dismissGlow}
      >
        {selectButton(true)}
        {(localCoverUrl || t.cover_url) ? (
          <img
            src={localCoverUrl || t.cover_url}
            alt=""
            loading="lazy"
            className="h-7 w-7 shrink-0 rounded object-cover"
            onError={(event) => {
              event.currentTarget.style.display = 'none'
            }}
          />
        ) : null}
        <div
          role="button"
          tabIndex={0}
          onClick={() => setFolded(false)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault()
              setFolded(false)
            }
          }}
          className="min-w-0 flex-1 cursor-pointer truncate text-sm"
          title="Desplegar pista"
        >
          <span className="font-medium text-fg">{t.track_name}</span>
          <span className="text-muted"> · {t.artists}</span>
        </div>
        {statusLabel && (
          <span className="hidden shrink-0 text-[11px] uppercase tracking-[0.12em] text-muted sm:inline" style={{ fontFamily: FONT_MONO }}>
            {statusLabel}
          </span>
        )}
        {hasNoResults && !downloaded && externalButtons(true)}
        {foldButton}
      </div>
    )
  }

  return (
    <div
      ref={cardRef}
      key={i}
      className={`group relative overflow-visible fade-in rounded-xl border bg-surface p-5 ${selected ? 'track-card-selected' : ''} ${justDownloaded ? 'just-downloaded border-emerald-400' : borderClass} ${ignored ? 'opacity-70' : ''}`}
      style={{ animationDelay: `${i * 40}ms` }}
      onClick={dismissGlow}
      title={justDownloaded ? 'Descarga completada · clic para quitar el brillo' : undefined}
    >
      {/* Una sola fila: seleccionar, título · artista · álbum, acciones y plegar.
          Sin portada: ya la muestra el embed de Spotify. */}
      <div className="flex items-center gap-3">
        {selectButton(false)}

        <div className="flex min-w-0 flex-1 items-baseline gap-x-2 overflow-hidden whitespace-nowrap">
          <h3 className="min-w-0 max-w-[45%] shrink-0 truncate text-base font-semibold leading-tight text-fg" title={t.track_name}>
            {t.track_name}
          </h3>
          {onSearchSoulseek ? (
            <>
              <span className="flex min-w-0 shrink items-baseline gap-x-1 overflow-hidden text-sm text-muted">
                <span aria-hidden="true" className="text-dim">·</span>
                {splitArtists(t.artists).map((artist, n, all) => (
                  <span key={artist} className="min-w-0 truncate">
                    <SoulseekSearchLink query={artist} onSearch={onSearchSoulseek} />
                    {n < all.length - 1 ? ',' : ''}
                  </span>
                ))}
              </span>
              {t.album && (
                <span className="flex min-w-0 shrink-[2] items-baseline gap-x-1 overflow-hidden text-sm text-dim">
                  <span aria-hidden="true">·</span>
                  <SoulseekSearchLink query={t.album} label="álbum" onSearch={onSearchSoulseek} />
                </span>
              )}
            </>
          ) : (
            <>
              <span className="min-w-0 shrink truncate text-sm text-muted" title={t.artists}>· {t.artists}</span>
              {t.album && <span className="min-w-0 shrink-[2] truncate text-sm text-dim" title={t.album}>· {t.album}</span>}
            </>
          )}
          <span className="hidden shrink-0 items-center gap-1 self-center text-xs text-muted md:flex" style={{ fontFamily: FONT_MONO }}>
            <Clock3 size={13} strokeWidth={1.8} aria-hidden="true" />
            {formatDuration(t.duration_ms)}
          </span>
        </div>

        {/* Derecha: ignorar y marcar descargada, en la misma fila. */}
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={() => onToggleIgnored(t, i)}
            aria-pressed={ignored}
            aria-label={ignored ? 'Quitar de ignoradas' : 'Ignorar pista'}
            title={ignored ? 'Restaurar pista' : 'Ignorar pista'}
            className={`flex h-9 items-center gap-2 whitespace-nowrap rounded-lg border px-3 text-sm transition-colors ${ignored
              ? 'border-amber-400/50 bg-amber-400/10 text-amber-200 hover:border-amber-400'
              : 'border-line text-muted hover:border-line-strong hover:text-fg'}`}
          >
            {ignored ? <Eye size={16} strokeWidth={2} /> : <EyeOff size={16} strokeWidth={2} />}
            <span className="hidden lg:inline">{ignored ? 'Restaurar' : 'Ignorar'}</span>
          </button>
          <button
            type="button"
            onClick={() => onToggleManualDownloaded(t, i)}
            disabled={actualDownloaded}
            aria-pressed={manuallyDownloaded}
            aria-label={actualDownloaded ? 'La canción ya está descargada' : manuallyDownloaded ? 'Quitar marca de descargada' : 'Marcar como descargada'}
            title={actualDownloaded ? 'Detectada en la biblioteca' : manuallyDownloaded ? 'Quitar marca de descargada' : 'Marcar como descargada'}
            className={`flex h-9 items-center gap-2 whitespace-nowrap rounded-lg border px-3 text-sm transition-colors ${downloaded
              ? 'border-accent/50 bg-accent/10 text-accent hover:border-accent'
              : 'border-line text-muted hover:border-accent/50 hover:text-fg'} disabled:cursor-default disabled:opacity-100`}
          >
            <CheckCircle2 size={16} strokeWidth={2} />
            <span className="hidden lg:inline">{downloaded ? 'Descargada' : 'Marcar descargada'}</span>
          </button>
        </div>
        <div className="relative z-20">{foldButton}</div>
      </div>

      {ignored && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-400/30 bg-amber-400/10 px-4 py-2.5">
          <span className="flex items-center gap-2 text-sm text-amber-100"><EyeOff size={15} /> Pista ignorada: no se incluye al descargar la selección.</span>
          <button
            type="button"
            onClick={() => onToggleIgnored(t, i)}
            className="flex items-center gap-2 rounded-lg bg-amber-300 px-3.5 py-2 text-sm font-medium text-surface transition-colors hover:bg-amber-200"
          >
            <RotateCcw size={15} /> Restaurar
          </button>
        </div>
      )}

      {downloadChips}
      {jobChip}

      {downloaded && !hasActivePreview && (
        <DownloadedFile
          path={filePath}
          streamUrl={filePath ? storedFileStreamUrl('downloads', filePath) : null}
          onReveal={filePath && onRevealFile ? () => onRevealFile(filePath) : null}
          manual={manuallyDownloaded && !actualDownloaded}
          onUnmark={() => onToggleManualDownloaded(t, i)}
        />
      )}

      {(!downloaded || hasActivePreview) && (spotifyTrackId || t.spotify_preview) && (
        <SpotifyEmbed
          trackId={spotifyTrackId}
          spotifyUrl={t.spotify_url}
          previewUrl={t.spotify_preview}
          open={embedOpen}
          onToggle={() => onToggleEmbed(i)}
          trackName={t.track_name}
          artists={t.artists}
          localPlaylists={localPlaylists}
          onSaveToLibrary={onSaveSpotifyPreview}
        />
      )}

      <div className="mt-4">{searchBar}</div>

      {search && (
        <div className="mt-3 border-t border-line pt-3">
          <SearchResults {...resultsProps} />
        </div>
      )}
    </div>
  )
}

export default memo(TrackCard)
