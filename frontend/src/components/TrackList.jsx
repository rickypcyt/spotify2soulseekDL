import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { Checkbox, TrackCardSkeleton } from './ui'
import { apiUrl } from '../api/client'
import TrackCard from './TrackCard'
import LazyMount from './LazyMount'
import TrackScrubber from './TrackScrubber'

const NO_DOWNLOADS = []
const NO_PREVIEWS = {}
// Tarjetas que se montan de entrada; el resto, al acercarse con el scroll.
const EAGER_CARDS = 8

function sameEntries(a, b) {
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length && keys.every((key) => a[key] === b[key])
}

/** Previews agrupadas por tarjeta dueña. Un grupo sin cambios conserva su referencia,
 *  así una preview en curso solo repinta su tarjeta y no la lista entera. */
function usePreviewsByOwner(previews) {
  const cache = useRef(new Map())
  return useMemo(() => {
    const groups = new Map()
    Object.entries(previews).forEach(([key, preview]) => {
      const owner = preview?.ownerKey ?? preview?.trackKey
      if (!owner) return
      if (!groups.has(owner)) groups.set(owner, {})
      groups.get(owner)[key] = preview
    })
    const next = new Map()
    groups.forEach((group, owner) => {
      const previous = cache.current.get(owner)
      next.set(owner, previous && sameEntries(previous, group) ? previous : group)
    })
    cache.current = next
    return next
  }, [previews])
}

// Funciones que TrackList pasa a cada TrackCard. Se envuelven en referencias
// estables que llaman siempre a la versión más reciente: así el memo de la
// tarjeta funciona aunque el padre las recree en cada render.
const CARD_HANDLERS = [
  'onToggleSelect', 'onTogglePick', 'onToggleManualDownloaded', 'onToggleIgnored', 'onToggleExpandedSearch',
  'onToggleCollapsedSearch', 'onUpdateQuery', 'onCopy', 'onSearchTrack', 'onStartPreview',
  'onSavePreview', 'onQuickSavePreview', 'onDiscardPreview', 'onCancelPreview', 'onSaveSpotifyPreview',
  'storedFileStreamUrl', 'storedFileUrl', 'onCancelDownload', 'onEmbedCover', 'onRefreshSearch', 'onCancelSearch',
  'onSearchSoulseek', 'onSearchExternal', 'onRevealFile', 'onDownloadDirect',
]

function useStableHandlers(props) {
  const latest = useRef(props)
  useLayoutEffect(() => {
    latest.current = props
  })
  return useMemo(() => Object.fromEntries(CARD_HANDLERS.map((name) => [
    name,
    (...args) => latest.current[name]?.(...args),
  ])), [])
}

export default function TrackList(props) {
  const handlers = useStableHandlers(props)
  const {
  tracks,
  singleColumn = false,
  layout = 'card',  // 'search': búsqueda directa en Soulseek (una sola «pista», lista completa)
  localPlaylists,
  formatFilters,
  minBitrate,
  libraryNames,
  loading,
  selected,
  picks,
  onSelectAll,
  onDownloadSelected,
  directSource = '',  // 'YouTube' | 'SoundCloud': la lista viene de ahí y se puede bajar con yt-dlp
  jobByUrl,           // Map enlace -> descarga con yt-dlp
  onDownloadSelectedDirect,
  onAutoSearchAll,
  getTrackSearch,
  isTrackDownloaded,
  getDownloadedFile,
  manualDownloadedTracks,
  ignoredTracks,
  trackIdentity,
  getTrackDownloads,
  getSpotifyTrackId,
  pickMode,
  formatPref,
  expandedSearches,
  collapsedSearches,
  previews,
  quickSaveLabel,
  header = null,  // cabecera de la sesión (título, carpeta…); va dentro del card con la barra de acciones
  } = props
  const previewsByOwner = usePreviewsByOwner(previews)
  const containerRef = useRef(null)

  // Pistas cuya descarga acabamos de ver pasar de «en curso» a 'completado'
  // (no las que ya estaban completas al cargar). Siguen en Pendientes con el
  // borde y su marca del riel en verde parpadeando hasta que se hace clic en ellas.
  const [justDone, setJustDone] = useState(() => new Set())
  const prevDownloadStates = useRef(null)
  useEffect(() => {
    const prev = prevDownloadStates.current
    const next = {}
    const finished = []
    tracks.forEach((t, i) => {
      getTrackDownloads(i).forEach((download) => {
        next[download.id] = download.state
        const before = prev?.[download.id]
        // `prev` existe = no es la carga inicial. Una descarga que aparece ya completada
        // (terminó entre dos sondeos) también cuenta como recién descargada.
        if (download.state === 'completado' && prev && before !== 'completado') finished.push(trackIdentity(t))
      })
    })
    prevDownloadStates.current = next
    if (finished.length > 0) setJustDone((current) => new Set([...current, ...finished]))
  })
  const identityOf = useRef(null)
  identityOf.current = (i) => trackIdentity(tracks[i] || {})
  // Referencia estable: no rompe el memo de las tarjetas.
  const dismissJustDone = useCallback((i) => {
    const key = identityOf.current(i)
    setJustDone((current) => {
      if (!current.has(key)) return current
      const next = new Set(current)
      next.delete(key)
      return next
    })
  }, [])
  const [activeEmbedIndex, setActiveEmbedIndex] = useState(null)
  const toggleEmbed = useCallback((i) => setActiveEmbedIndex((prev) => (prev === i ? null : i)), [])
  const gridClass = singleColumn ? 'grid grid-cols-1 gap-4' : 'grid grid-cols-1 gap-4 xl:grid-cols-2'

  // Card flotante con la cabecera de la sesión y, debajo, la barra de acciones.
  const headerCard = (toolbar = null) => {
    if (!header && !toolbar) return null
    return (
      <div className="float-card mb-4 rounded-xl p-4">
        {header}
        {toolbar && <div className={header ? 'mt-4 border-t border-white/[0.07] pt-4' : ''}>{toolbar}</div>}
      </div>
    )
  }

  if (loading) {
    return (
      <>
        {headerCard()}
        <div className={gridClass} aria-label="Cargando pistas">
          {Array.from({ length: 6 }, (_, index) => <TrackCardSkeleton key={index} />)}
        </div>
      </>
    )
  }

  if (tracks.length === 0) {
    return (
      <>
        {headerCard()}
        <div className="flex h-48 flex-col items-center justify-center rounded-lg border border-dashed border-line text-center text-sm text-dim">
          <p>Pegá el link de una playlist para ver sus pistas acá.</p>
        </div>
      </>
    )
  }

  const isDownloaded = (t, i) =>
    isTrackDownloaded(t) ||
    manualDownloadedTracks.has(trackIdentity(t)) ||
    getTrackDownloads(i).some((d) => d.state === 'completado')

  const isIgnored = (t) => ignoredTracks.has(trackIdentity(t))

  // Si el track tiene un preview en curso (bajando audio) se queda en
  // pendientes aunque la descarga haya terminado: moverlo a "Descargadas"
  // remontaría la card y cortaría la transferencia. Un preview ya
  // completado no retiene la tarjeta: la canción descargada pasa a
  // "Descargadas" aunque quede un preview guardado.
  const previewsOf = (t) => previewsByOwner.get(trackIdentity(t)) || NO_PREVIEWS
  const hasActivePreview = (t) => Object.values(previewsOf(t)).some(
    (preview) => ['encolando', 'descargando'].includes(preview.state),
  )

  // Búsqueda terminada sin resultados (la tarjeta se pliega sola; marca roja en el riel).
  const hasNoResults = (i) => {
    const raw = getTrackSearch(i)?.raw
    return Boolean(raw?.isComplete && (raw.results || []).length === 0)
  }

  // Id de la búsqueda si terminó con resultados (para el riel: blanco, parpadeando hasta verla).
  const searchedId = (i) => {
    const search = getTrackSearch(i)
    const raw = search?.raw
    return raw?.isComplete && (raw.results || []).length > 0 ? String(search.searchId || `track-${i}`) : ''
  }

  const indexed = tracks.map((t, i) => {
    const downloaded = isDownloaded(t, i)
    const justDownloaded = downloaded && justDone.has(trackIdentity(t))
    return {
      track: t,
      index: i,
      downloaded,
      justDownloaded,
      noResults: !downloaded && hasNoResults(i),
      ignored: isIgnored(t),
      pinned: downloaded && (justDownloaded || hasActivePreview(t)),
    }
  })
  const ignoredList = indexed.filter((item) => item.ignored && !item.downloaded)
  const pendingTracks = indexed.filter((item) => (!item.downloaded || item.pinned) && !item.ignored)
  const downloadedTracks = indexed.filter((item) => item.downloaded && !item.pinned)
  const downloadedCount = downloadedTracks.length
  const ignoredCount = ignoredList.length

  // Array vacío compartido: uno nuevo en cada render rompería el memo de la tarjeta.
  const trackDownloadsOf = (i) => {
    const list = getTrackDownloads(i)
    return list.length > 0 ? list : NO_DOWNLOADS
  }

  const renderCard = (item, position) => {
    const { track: t, index: i } = item
    return (
      <div
        key={i}
        data-track-index={i}
        data-pending={(!item.downloaded || item.pinned) && !item.ignored ? 'true' : undefined}
        data-just-downloaded={item.justDownloaded ? 'true' : undefined}
        data-no-results={item.noResults ? 'true' : undefined}
        // Búsqueda en Soulseek terminada con resultados (el riel la marca en blanco).
        data-searched={searchedId(i) || undefined}
        // Sin resultados va plegada: a todo el ancho es una fila fina y no deja un hueco
        // al lado de una tarjeta alta en el grid de dos columnas.
        className={`min-w-0 ${item.noResults && layout !== 'search' ? 'xl:col-span-2' : ''}`}
      >
      <LazyMount eager={position < EAGER_CARDS}>
      <TrackCard
        track={t}
        index={i}
        localPlaylists={localPlaylists}
        formatFilters={formatFilters}
        minBitrate={minBitrate}
        libraryNames={libraryNames}
        selected={selected.has(i)}
        onToggleSelect={handlers.onToggleSelect}
        picks={picks?.[i]}
        onTogglePick={handlers.onTogglePick}
        actualDownloaded={isTrackDownloaded(t)}
        manuallyDownloaded={manualDownloadedTracks.has(trackIdentity(t))}
        onToggleManualDownloaded={handlers.onToggleManualDownloaded}
        ignored={ignoredTracks.has(trackIdentity(t))}
        onToggleIgnored={handlers.onToggleIgnored}
        trackDownloads={trackDownloadsOf(i)}
        justDownloaded={item.justDownloaded}
        onDismissJustDownloaded={dismissJustDone}
        downloadedPath={item.downloaded ? getDownloadedFile?.(t) || null : null}
        onRevealFile={handlers.onRevealFile}
        spotifyTrackId={getSpotifyTrackId(t.spotify_url)}
        search={getTrackSearch(i)}
        expandedSearches={expandedSearches}
        onToggleExpandedSearch={handlers.onToggleExpandedSearch}
        collapsedSearches={collapsedSearches}
        onToggleCollapsedSearch={handlers.onToggleCollapsedSearch}
        onUpdateQuery={handlers.onUpdateQuery}
        onCopy={handlers.onCopy}
        onSearchTrack={handlers.onSearchTrack}
        pickMode={pickMode}
        formatPref={formatPref}
        previews={previewsOf(t)}
        onStartPreview={handlers.onStartPreview}
        onSavePreview={handlers.onSavePreview}
        quickSaveLabel={quickSaveLabel}
        onQuickSavePreview={handlers.onQuickSavePreview}
        onDiscardPreview={handlers.onDiscardPreview}
        onCancelPreview={handlers.onCancelPreview}
        onSaveSpotifyPreview={handlers.onSaveSpotifyPreview}
        storedFileStreamUrl={handlers.storedFileStreamUrl}
        storedFileUrl={handlers.storedFileUrl}
        onCancelDownload={handlers.onCancelDownload}
        onEmbedCover={handlers.onEmbedCover}
        onRefreshSearch={handlers.onRefreshSearch}
        onCancelSearch={handlers.onCancelSearch}
        onSearchSoulseek={props.onSearchSoulseek ? handlers.onSearchSoulseek : undefined}
        onSearchExternal={props.onSearchExternal ? handlers.onSearchExternal : undefined}
        externalJob={t.source_url ? jobByUrl?.get(t.source_url) : undefined}
        onDownloadDirect={handlers.onDownloadDirect}
        embedOpen={activeEmbedIndex === i}
        layout={layout}
        onToggleEmbed={toggleEmbed}
      />
      </LazyMount>
      </div>
    )
  }

  // Búsqueda directa: sin secciones (descargadas/ignoradas) ni contadores de playlist.
  if (layout === 'search') {
    return (
      <div className="space-y-3">
        {headerCard(
        <div className="flex flex-wrap items-center justify-end gap-2">
          <span className="mr-auto text-xs text-muted">Marcá resultados con la casilla y descargalos juntos.</span>
          <button
            onClick={onDownloadSelected}
            disabled={selected.size === 0}
            className="rounded bg-[#FFFFFF] px-2.5 py-1 text-xs font-medium text-surface transition-colors hover:bg-[#f0b25c] disabled:cursor-not-allowed disabled:opacity-40"
          >
            descargar marcados
          </button>
        </div>
        )}
        {indexed.map((item, position) => renderCard(item, position))}
      </div>
    )
  }

  return (
    // Riel en una columna propia: no tapa las tarjetas y puede ocupar toda la altura.
    <div ref={containerRef} className="flex items-start gap-3">
      <div className="min-w-0 flex-1">
      {headerCard(
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 text-sm text-muted">
          <label className="flex cursor-pointer items-center gap-2">
            <Checkbox
              checked={selected.size === tracks.length && tracks.length > 0}
              indeterminate={selected.size > 0 && selected.size < tracks.length}
              onChange={(checked) => onSelectAll(checked)}
              title="Seleccionar todas"
            />
            {selected.size} de {tracks.length} seleccionada{selected.size === 1 ? '' : 's'}
          </label>
          <span className="text-dim">·</span>
          <span>{tracks.length} en total · {pendingTracks.length} pendientes · {downloadedCount} descargadas{ignoredCount > 0 ? ` · ${ignoredCount} ignoradas` : ''}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={onDownloadSelected}
            disabled={selected.size === 0}
            className="rounded bg-[#FFFFFF] px-2.5 py-1 text-xs font-medium text-surface transition-colors hover:bg-[#f0b25c] disabled:cursor-not-allowed disabled:opacity-40"
          >
            {directSource ? 'descargar de Soulseek' : 'descargar seleccionadas'}
          </button>
          {directSource && (
            <button
              onClick={onDownloadSelectedDirect}
              disabled={selected.size === 0}
              title={`Bajar las seleccionadas de ${directSource} con yt-dlp, en AIFF`}
              className="rounded bg-[#FFFFFF] px-2.5 py-1 text-xs font-medium text-surface transition-colors hover:bg-[#f0b25c] disabled:cursor-not-allowed disabled:opacity-40"
            >
              descargar de {directSource}
            </button>
          )}
          <button
            onClick={onAutoSearchAll}
            className="rounded border border-[#FFFFFF]/40 bg-[#FFFFFF]/10 px-2.5 py-1 text-xs text-[#FFFFFF] transition-colors hover:bg-[#FFFFFF]/20"
          >
            {directSource ? 'buscar todas en Soulseek' : 'buscar todas'}
          </button>
          <a href={apiUrl('/api/download/csv')}>
            <button className="rounded border border-line px-2.5 py-1 text-xs text-muted transition-colors hover:border-line-strong hover:text-fg">
              exportar CSV
            </button>
          </a>
          <a href={apiUrl('/api/download/soulseek')}>
            <button className="rounded border border-line px-2.5 py-1 text-xs text-muted transition-colors hover:border-line-strong hover:text-fg">
              exportar búsquedas
            </button>
          </a>
        </div>
      </div>
      )}

      {/* Descargadas (colapsable) */}
      {downloadedTracks.length > 0 && (
        <details className="group mb-6 rounded-lg border border-line bg-sunken">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-3 py-2.5 text-xs font-medium uppercase tracking-[0.14em] text-accent [&::-webkit-details-marker]:hidden">
            <span>Descargadas · {downloadedCount}</span>
            <ChevronDown size={14} className="shrink-0 transition-transform duration-150 group-open:rotate-180" />
          </summary>
          <div className={`${gridClass} border-t border-line p-3`}>
            {downloadedTracks.map(renderCard)}
          </div>
        </details>
      )}

      {/* Ignoradas (colapsable) */}
      {ignoredCount > 0 && (
        <details className="group mb-6 rounded-lg border border-line bg-sunken">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-3 py-2.5 text-xs font-medium uppercase tracking-[0.14em] text-muted [&::-webkit-details-marker]:hidden">
            <span>Ignoradas · {ignoredCount}</span>
            <ChevronDown size={14} className="shrink-0 transition-transform duration-150 group-open:rotate-180" />
          </summary>
          <div className={`${gridClass} border-t border-line p-3`}>
            {ignoredList.map(renderCard)}
          </div>
        </details>
      )}

      {/* Pendientes */}
      {pendingTracks.length > 0 && (
        <div>
          <h3 className="mb-3 text-xs font-medium uppercase tracking-[0.14em] text-muted">
            Pendientes · {pendingTracks.length}
          </h3>
          <div className={gridClass}>
            {pendingTracks.map(renderCard)}
          </div>
        </div>
      )}
      </div>
      <TrackScrubber containerRef={containerRef} tracks={tracks} />
    </div>
  )
}
