import { memo, useEffect, useRef, useState } from 'react'
import { Check, CheckCircle2, ChevronDown, ChevronUp, Clock3, Copy, Eye, EyeOff, RotateCcw, Search } from 'lucide-react'
import { Chip } from './ui'
import SearchResults from './SearchResults'
import SpotifyEmbed from './SpotifyEmbed'
import { FONT_MONO, formatDuration } from '../constants'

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
      <Search size={11} className="shrink-0 opacity-0 transition-opacity group-hover/search:opacity-100" aria-hidden="true" />
    </button>
  )
}

// memo: durante una búsqueda masiva solo se repinta la tarjeta cuyos datos cambian.
// Las funciones que recibe son estables (TrackList las envuelve).
function TrackCard({
  track,
  index,
  localPlaylists,
  formatFilters,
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
  layout = 'card',  // 'search': búsqueda directa en Soulseek, solo la búsqueda y la lista de resultados
}) {
  const t = track
  const i = index
  const downloaded = actualDownloaded || manuallyDownloaded || trackDownloads.some((download) => download.state === 'completado')
  const localCoverUrl = trackDownloads.find((download) => download.state === 'completado' && download.coverUrl)?.coverUrl

  // Preview de Soulseek aún en transferencia en los resultados de este
  // track: no debe cortarse cuando la descarga del track termina. Mismo
  // criterio que TrackList: un preview completado no retiene la tarjeta.
  const hasActivePreview = Boolean(
    search && (search.raw?.results || []).some((res) => {
      const preview = previews[`${res.username}|${res.filename}`]
      return preview && ['encolando', 'descargando'].includes(preview.state)
    })
  )

  const hasDownloading = trackDownloads.some((download) => download.state === 'descargando')
  const hasQueued = trackDownloads.some((download) => download.state === 'encolando')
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

  // Brillo al terminar una descarga: solo cuando vemos la transición a
  // 'completado' en vivo (no al cargar descargas ya completadas). Se quita
  // al hacer clic en la tarjeta.
  const [justDownloaded, setJustDownloaded] = useState(false)
  const prevStates = useRef(null)
  const cardRef = useRef(null)

  useEffect(() => {
    const prev = prevStates.current
    const next = {}
    let finished = false
    trackDownloads.forEach((download) => {
      next[download.id] = download.state
      if (prev && download.state === 'completado' && prev[download.id] !== 'completado') {
        finished = true
      }
    })
    prevStates.current = next
    if (!finished) return

    setJustDownloaded(true)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trackDownloads])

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
      onClick={justDownloaded ? () => setJustDownloaded(false) : undefined}
      title={justDownloaded ? 'Descarga completada · clic para quitar el brillo' : undefined}
    >
      <div className="flex items-start gap-4">
        {/* Izquierda: seleccionar y, debajo, la portada. */}
        <div className="flex shrink-0 flex-col items-center gap-2.5">
          {selectButton(false)}
          {(localCoverUrl || t.cover_url) ? (
            <img
              src={localCoverUrl || t.cover_url}
              alt={`Portada de ${t.track_name}`}
              loading="lazy"
              className="h-16 w-16 shrink-0 rounded-lg object-cover"
              onError={(event) => {
                event.currentTarget.style.display = 'none'
              }}
            />
          ) : null}
        </div>

        {/* Centro: título, artista y álbum en líneas propias. */}
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-base font-semibold leading-tight text-fg" title={t.track_name}>
            {t.track_name}
          </h3>
          {onSearchSoulseek ? (
            <>
              <p className="mt-1 flex min-w-0 flex-wrap items-center gap-x-1 text-sm text-muted">
                {splitArtists(t.artists).map((artist, n, all) => (
                  <span key={artist} className="min-w-0 max-w-full truncate">
                    <SoulseekSearchLink query={artist} onSearch={onSearchSoulseek} />
                    {n < all.length - 1 ? ',' : ''}
                  </span>
                ))}
              </p>
              {t.album && (
                <p className="mt-0.5 flex min-w-0 text-sm text-dim">
                  <SoulseekSearchLink query={t.album} label="álbum" onSearch={onSearchSoulseek} />
                </p>
              )}
            </>
          ) : (
            <>
              <p className="mt-1 truncate text-sm text-muted">{t.artists}</p>
              {t.album && <p className="mt-0.5 truncate text-sm text-dim">{t.album}</p>}
            </>
          )}
          <div className="mt-1.5 flex items-center gap-1.5 text-xs text-muted" style={{ fontFamily: FONT_MONO }}>
            <Clock3 size={14} strokeWidth={1.8} aria-hidden="true" />
            <span>{formatDuration(t.duration_ms)}</span>
          </div>
        </div>

        {/* Derecha: ignorar y marcar descargada, uno debajo del otro. */}
        <div className="flex shrink-0 flex-col items-stretch gap-2">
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
            <span className="hidden sm:inline">{ignored ? 'Restaurar' : 'Ignorar'}</span>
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
            <span className="hidden sm:inline">{downloaded ? 'Descargada' : 'Marcar descargada'}</span>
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
      {downloaded && !hasActivePreview && (
        <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center bg-bg/70 p-4 text-center backdrop-blur-[2px] transition-[backdrop-filter] duration-200 group-hover:backdrop-blur-0">
          <div className="flex max-w-[90%] flex-col items-center gap-1.5">
            <p className="max-w-full truncate text-sm font-semibold text-fg" title={t.track_name}>{t.track_name}</p>
            <p className="max-w-full truncate text-xs text-muted" title={t.artists}>{t.artists || 'Artista desconocido'}</p>
            <span className="mt-1 rounded-lg border border-muted/50 bg-surface/90 px-4 py-2 text-xs font-medium uppercase tracking-[0.12em] text-fg">
              Este track ya se ha descargado
            </span>
            {manuallyDownloaded && !actualDownloaded && (
              <button
                type="button"
                onClick={() => onToggleManualDownloaded(t, i)}
                className="pointer-events-auto mt-2 flex items-center gap-2 rounded-lg bg-[#FFFFFF] px-4 py-2.5 text-sm font-medium text-surface shadow-lg transition-colors hover:bg-fg"
              >
                <RotateCcw size={16} /> Quitar marca de descargada
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

export default memo(TrackCard)
