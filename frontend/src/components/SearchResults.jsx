import AudioPlayer from './AudioPlayer'
import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, Download, Loader2, RefreshCw, X } from 'lucide-react'
import { apiUrl, requestJson } from '../api/client'
import { Chip } from './ui'
import PlaylistSelectModal from './PlaylistSelectModal'
import SearchActions from './SearchActions'
import { FONT_MONO, RESULTS_PER_TRACK, formatResultDuration, formatSize, formatSpeed } from '../constants'
import { extOf, pickBest, rankResults } from '../utils/resultPicker'

const LOSSLESS_EXTS = new Set(['flac', 'wav', 'alac', 'aiff', 'aif', 'ape', 'wv'])

function splitPath(fullName) {
  const parts = String(fullName).split(/[\\/]/).filter(Boolean)
  const file = parts.pop() || String(fullName)
  const base = file.replace(/\.[a-z0-9]{2,5}$/i, '') || file
  // Solo las dos últimas carpetas: suelen ser "Artista\Álbum".
  const folder = parts.slice(-2).join(' / ')
  return { base, folder }
}

function qualityTier(res) {
  const ext = extOf(res)
  const kbps = res.bitrate ? Math.round(res.bitrate / 1000) : null
  if (LOSSLESS_EXTS.has(ext)) {
    const depth = res.bitDepth || res.bit_depth
    const rate = res.sampleRate || res.sample_rate
    const sub = depth && rate ? `${depth}/${Math.round(rate / 100) / 10}` : 'lossless'
    return { sub, label: 'Sin pérdida', text: 'text-accent' }
  }
  if (kbps && kbps >= 256) {
    return { sub: `${kbps}k`, label: `${kbps} kbps`, text: 'text-fg' }
  }
  if (kbps) {
    return { sub: `${kbps}k`, label: `${kbps} kbps · calidad baja`, text: 'text-amber-300' }
  }
  return { sub: '—', label: 'Bitrate desconocido', text: 'text-muted' }
}

function formatEta(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return null
  const total = Math.ceil(seconds)
  if (total < 60) return `${total}s`
  const minutes = Math.floor(total / 60)
  const remainingSeconds = total % 60
  if (minutes < 60) return remainingSeconds ? `${minutes}m ${remainingSeconds}s` : `${minutes}m`
  const hours = Math.floor(minutes / 60)
  const remainingMinutes = minutes % 60
  return remainingMinutes ? `${hours}h ${remainingMinutes}m` : `${hours}h`
}

function previewStatusLabel(preview) {
  const rawState = String(preview.transferState || '').toLowerCase()
  if (preview.state === 'encolando' || ['queued', 'queue', 'pending'].some((state) => rawState.includes(state))) {
    return 'en cola · esperando conexión'
  }
  if (['connecting', 'initializing', 'requested', 'negotiating'].some((state) => rawState.includes(state))) {
    return `conectando · ${Math.round(preview.percent || 0)}%`
  }
  if (rawState.includes('downloading') || rawState.includes('transferring')) {
    const speed = preview.transferSpeed ? formatSpeed(preview.transferSpeed) : 'sin velocidad todavía'
    const eta = preview.bytesRemaining && preview.transferSpeed
      ? formatEta(preview.bytesRemaining / preview.transferSpeed)
      : null
    return `descargando ${Math.round(preview.percent || 0)}% · ${speed}${eta ? ` · quedan ${eta}` : ''}`
  }
  if (rawState === 'unknown' || !rawState || rawState === 'starting') {
    return `consultando estado · ${Math.round(preview.percent || 0)}%`
  }
  return `${preview.transferState} · ${Math.round(preview.percent || 0)}%`
}

export default function SearchResults({
  search,
  limit = RESULTS_PER_TRACK,
  pickMode,
  formatPref,
  expanded,
  onToggleExpanded,
  collapsed,
  onToggleCollapsed,
  trackDownloaded,
  trackDownloads,
  localPlaylists = [],
  formatFilters = [],
  previews = {},
  onStartPreview,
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
}) {
  const s = search
  const rawResults = s.raw?.results
  // Ordenar miles de resultados es caro: solo cuando cambian ellos o las preferencias.
  const allResults = useMemo(
    () => rankResults(rawResults || [], s.query, pickMode, formatPref, formatFilters),
    [rawResults, s.query, pickMode, formatPref, formatFilters],
  )
  const bestPick = useMemo(
    () => pickBest(allResults, pickMode, formatPref, formatFilters),
    [allResults, pickMode, formatPref, formatFilters],
  )
  // Estado online de los usuarios: solo de los primeros resultados, y la clave
  // solo cambia cuando cambia ese top (no en cada sondeo).
  const usernameKey = useMemo(() => [...new Set(
    allResults.slice(0, 40).map((result) => result.username).filter(Boolean)
  )].slice(0, 25).sort().join("\u001f"), [allResults])
  const [presences, setPresences] = useState({})
  const [openSavePlaylistMenu, setOpenSavePlaylistMenu] = useState(null)
  const audioRef = useRef(null)

  useEffect(() => {
    const usernames = usernameKey ? usernameKey.split("\u001f") : []
    if (!usernames.length) return undefined
    let cancelled = false
    requestJson('/api/soulseek/users/status', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ usernames }),
    }).then((data) => {
      if (!cancelled) setPresences((previous) => ({ ...previous, ...(data.statuses || {}) }))
    }).catch(() => {})
    return () => {
      cancelled = true
    }
  }, [usernameKey])

  if (!s.raw) {
    return (
      <div className="px-1 py-2 text-sm text-muted" style={{ fontFamily: FONT_MONO }}>
        <p>esperando resultados&hellip;</p>
        <SearchActions searchId={s.searchId} onRefresh={onRefreshSearch} onCancel={onCancelSearch} />
      </div>
    )
  }
  const total = allResults.length

  if (s.raw.error || s.raw.status === 'error') {
    return (
      <div className="py-2">
        <Chip tone="coral">
          error · {typeof s.raw.error === 'string' ? s.raw.error : JSON.stringify(s.raw.error)}
        </Chip>
      </div>
    )
  }

  const normalizedStatus = String(s.raw.status || s.raw.state || s.status || '').toLowerCase()
  const terminalStatuses = new Set(['completed', 'complete', 'finished', 'failed', 'cancelled', 'canceled', 'error'])
  const activeStatuses = new Set(['active', 'searching', 'inprogress', 'in_progress', 'pending', 'running', 'queued', 'started', 'buscando'])
  const stillSearching =
    !s.raw?.isComplete &&
    !terminalStatuses.has(normalizedStatus) &&
    (activeStatuses.has(normalizedStatus) || !normalizedStatus && (s.pollCount || 0) < 10)

  if (!Array.isArray(allResults) || allResults.length === 0) {
    return stillSearching ? (
      <div className="py-2">
        <Chip tone="amber">
          buscando…{s.raw?.resultsCount ? ` ${s.raw.resultsCount} archivos encontrados` : ''}
        </Chip>
      </div>
    ) : (
      <p className="py-2 text-xs text-muted">
        sin resultados
      </p>
    )
  }

  const results = allResults
  // Si hay un preview sonando en este bloque no lo cerramos al completarse la
  // descarga: el reproductor no debe desaparecer mientras se escucha.
  const hasActivePreview = results.some((res) => {
    const preview = previews[`${res.username}|${res.filename}`]
    return preview && preview.state !== 'error'
  })
  const getDownloadForResult = (res) => trackDownloads.find((download) =>
    download.username === res.username && download.filename === res.filename
  )

  return (
    <details
      key={s.searchId}
      open={!collapsed && (!trackDownloaded || hasActivePreview)}
      onToggle={(event) => {
        const isOpen = event.currentTarget.open
        onToggleCollapsed(s.searchId, isOpen)
      }}
      className="group rounded-md border border-line bg-sunken"
    >
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-2.5 py-2 text-[11px] text-muted [&::-webkit-details-marker]:hidden">
        <span style={{ fontFamily: FONT_MONO }}>
          {total} {total === 1 ? 'resultado' : 'resultados'} en Soulseek
        </span>
        <ChevronDown size={14} className="shrink-0 transition-transform duration-150 group-open:rotate-180" />
      </summary>
      <div className="border-t border-line">
      <div className="max-h-[300px] divide-y divide-line overflow-y-auto">
      {results.map((res, i) => {
        const resultDownload = getDownloadForResult(res)
        const activePreview = previews[`${res.username}|${res.filename}`]
        const isThisPreview = Boolean(activePreview)
        const isBusy = activePreview && !activePreview.error && activePreview.state !== 'completado'
        const progress = Math.min(100, Math.max(0, Number(resultDownload?.percent || 0)))
        const remainingBytes = Number(res.size) * (1 - progress / 100)
        const eta = resultDownload?.state === 'completado'
          ? null
          : formatEta(remainingBytes / Number(res.speed))
        const presence = presences[res.username] || 'desconocido'
        const presenceTitle = eta
          ? `Usuario ${presence} · descarga aproximada: ${eta}`
          : `Usuario ${presence}`
        const fullName = res.filename || res.file || res.name || res.path || `Resultado ${i + 1}`
        const { base, folder } = splitPath(fullName)
        const ext = extOf(res)
        const quality = qualityTier(res)
        const isBest = res === bestPick
        const duration = formatResultDuration(res)
        const isTransferring = isThisPreview && ['encolando', 'descargando'].includes(activePreview.state)
        const previewProgress = isTransferring ? Math.min(100, Math.max(0, Number(activePreview.percent || 0))) : 0
        return (
        <div
          key={`${res.username || 'unknown'}|${res.filename || res.path || i}|${res.size || 0}`}
          className={`relative px-3 py-2.5 transition-colors ${isBest
            ? 'border-l-2 border-l-accent bg-accent/[0.04]'
            : isThisPreview
              ? 'bg-surface'
              : 'hover:bg-surface'}`}
        >
          <div className="flex items-start gap-2.5">
            <div
              className={`w-14 shrink-0 pt-0.5 leading-tight ${quality.text}`}
              style={{ fontFamily: FONT_MONO }}
              title={quality.label}
            >
              <span className="block text-[12px] font-semibold">{(ext || '?').toUpperCase().slice(0, 4)}</span>
              <span className="block text-[10px] opacity-75">{quality.sub}</span>
            </div>

            <div className="min-w-0 flex-1">
              <div className="flex items-start gap-1.5">
                <p className="min-w-0 flex-1 break-words [overflow-wrap:anywhere] text-[13px] font-medium leading-snug text-fg" title={fullName}>
                  {base}
                </p>
                {isBest && (
                  <span className="shrink-0 pt-0.5 text-[10px] font-medium uppercase tracking-wider text-accent">
                    Recomendado
                  </span>
                )}
              </div>
              {folder && (
                <p className="mt-0.5 truncate [direction:rtl] text-left text-[11px] text-dim" title={folder}>
                  {folder}
                </p>
              )}
              <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-muted tabular-nums" style={{ fontFamily: FONT_MONO }}>
                {res.username && (
                  <span className="inline-flex min-w-0 items-center gap-1.5" title={presenceTitle}>
                    <span
                      aria-label={presenceTitle}
                      className={`h-1.5 w-1.5 shrink-0 rounded-full ${presences[res.username] === 'Online'
                        ? 'bg-emerald-400'
                        : presences[res.username] === 'Away'
                          ? 'bg-amber-400'
                          : presences[res.username] === 'Offline'
                            ? 'bg-slate-500'
                            : 'bg-slate-600'
                      }`}
                    />
                    <span className="max-w-[140px] truncate">{res.username}</span>
                  </span>
                )}
                {res.size ? (
                  <span>{formatSize(res.size)}</span>
                ) : null}
                {res.speed ? (
                  <span>{formatSpeed(res.speed)}</span>
                ) : null}
                {duration && (
                  <span>{duration}</span>
                )}
                {eta && !isTransferring && (
                  <span className="text-dim" title="Tiempo estimado de descarga">~{eta}</span>
                )}
              </div>
            </div>

            <div className="flex shrink-0 flex-col items-end gap-1">
              <button
                onClick={() => onStartPreview(res)}
                disabled={isBusy}
                title="Descargar y previsualizar"
                className={`result-dl inline-flex items-center gap-1.5 rounded font-medium ${isBest ? 'is-best' : ''}`}
              >
                {isTransferring ? <Loader2 size={12} className="animate-spin" /> : <Download size={12} strokeWidth={2.2} />}
                {isTransferring ? 'Bajando' : 'Descargar'}
              </button>
              {isThisPreview && activePreview.state !== 'completado' && activePreview.state !== 'error' && (
                <button
                  onClick={() => onCancelPreview(res)}
                  className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] text-muted transition-colors hover:text-[#F28B82]"
                >
                  <X size={11} /> Cancelar
                </button>
              )}
            </div>
          </div>

          {isTransferring && (
            <div className="mt-2">
              <p className="mb-1 text-[10.5px] text-amber-200/90" style={{ fontFamily: FONT_MONO }}>
                {previewStatusLabel(activePreview)}
              </p>
              <div className="h-1 overflow-hidden rounded-full bg-line">
                <div
                  className="h-full rounded-full bg-amber-300 transition-[width] duration-500"
                  style={{ width: `${Math.max(previewProgress, 3)}%` }}
                />
              </div>
            </div>
          )}
          {isThisPreview && (
            <div className="mt-2">

              {activePreview.state === 'completado' && activePreview.path && (
                <>
                  <div className="mt-1 flex items-center gap-2">
                    <AudioPlayer
                      audioRef={audioRef}
                      size="sm"
                      src={activePreview.savedPath
                        ? storedFileStreamUrl('downloads', activePreview.savedPath)
                        : apiUrl(`/api/preview/stream?path=${encodeURIComponent(activePreview.path)}`)}
                      className="min-w-0 flex-1"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        audioRef.current?.pause()
                        audioRef.current?.load()
                      }}
                      title="Recargar preview"
                      aria-label="Recargar preview"
                      className="shrink-0 rounded border border-line px-1.5 py-1 text-muted transition-colors hover:border-[#FFFFFF]/40 hover:text-fg"
                    >
                      <RefreshCw size={11} />
                    </button>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {quickSaveLabel && !activePreview.savedPath && (
                      <button
                        onClick={() => {
                          audioRef.current?.pause()
                          audioRef.current?.removeAttribute('src')
                          audioRef.current?.load()
                          onQuickSavePreview(activePreview)
                        }}
                        title={`Guardar directo en la carpeta “${quickSaveLabel}”`}
                        className="max-w-56 truncate rounded border border-[#1DB954]/50 px-2 py-1 text-[11px] font-medium text-[#1DB954] transition-colors hover:bg-[#1DB954]/10"
                      >
                        Guardar en {quickSaveLabel}
                      </button>
                    )}
                    <button
                      onClick={() => {
                        if (localPlaylists.length > 0 && !activePreview.savedPath) {
                          setOpenSavePlaylistMenu(activePreview.filename)
                        } else {
                          audioRef.current?.pause()
                          audioRef.current?.removeAttribute('src')
                          audioRef.current?.load()
                          onSavePreview(activePreview)
                        }
                      }}
                      disabled={Boolean(activePreview.savedPath)}
                      className="rounded border border-[#FFFFFF]/40 px-2 py-1 text-[11px] font-medium text-[#FFFFFF] transition-colors hover:bg-[#FFFFFF]/10 disabled:cursor-default disabled:opacity-60"
                    >
                      {activePreview.savedPath ? 'Guardado en biblioteca' : 'guardar en otra carpeta'}
                    </button>
                    <PlaylistSelectModal
                      open={openSavePlaylistMenu === activePreview.filename}
                      playlists={localPlaylists}
                      subtitle={activePreview.filename}
                      onClose={() => setOpenSavePlaylistMenu(null)}
                      onSelect={(playlist) => {
                        audioRef.current?.pause()
                        audioRef.current?.removeAttribute('src')
                        audioRef.current?.load()
                        setOpenSavePlaylistMenu(null)
                        if (playlist) onSavePreview(activePreview, playlist)
                        else onSavePreview(activePreview)
                      }}
                    />
                    {!activePreview.savedPath && (
                      <button
                        onClick={() => {
                          audioRef.current?.pause()
                          audioRef.current?.removeAttribute('src')
                          audioRef.current?.load()
                          onDiscardPreview(activePreview)
                        }}
                        className="rounded border border-muted/40 px-2 py-1 text-[11px] text-muted transition-colors hover:border-muted hover:text-fg"
                      >
                        descartar archivo
                      </button>
                    )}
                    <a
                      href={activePreview.savedPath
                        ? storedFileUrl('downloads', activePreview.savedPath)
                        : storedFileUrl('previews', activePreview.path)}
                      className="inline-flex rounded border border-line px-2 py-1 text-[11px] text-muted transition-colors hover:border-[#FFFFFF]/40 hover:text-fg"
                    >
                      Descargar archivo
                    </a>
                  </div>
                </>
              )}
              {activePreview.state === 'offline' && (
                <Chip tone="amber">usuario offline · inténtalo más tarde</Chip>
              )}
              {activePreview.state === 'no_disponible' && (
                <Chip tone="amber">usuario no disponible</Chip>
              )}
              {activePreview.state === 'error' && (
                <Chip tone="coral">error · {activePreview.error}</Chip>
              )}

            </div>
          )}
          {resultDownload && (
            <div className="mt-2">
              {resultDownload.state === 'encolando' && <Chip tone="queued">encolando</Chip>}
              {resultDownload.state === 'descargando' && (
                <Chip tone="active">descargando {Math.round(resultDownload.percent || 0)}%</Chip>
              )}
              {resultDownload.state === 'completado' && resultDownload.path && (
                <Chip tone="teal">guardado · {resultDownload.path}</Chip>
              )}
              {resultDownload.state === 'cancelado' && <Chip tone="neutral">cancelado</Chip>}
              {resultDownload.state === 'offline' && (
                <Chip tone="amber">usuario offline · inténtalo más tarde</Chip>
              )}
              {resultDownload.state === 'no_disponible' && (
                <Chip tone="amber">usuario no disponible</Chip>
              )}
              {resultDownload.state === 'error' && (
                <Chip tone="coral">error · {resultDownload.error}</Chip>
              )}
              {!['completado', 'error', 'cancelado', 'offline', 'no_disponible'].includes(resultDownload.state) && (
                <button
                  onClick={() => onCancelDownload(resultDownload.id)}
                  className="ml-2 rounded border border-[#FFFFFF]/40 px-2 py-1 text-[11px] text-[#FFFFFF] transition-colors hover:bg-[#FFFFFF]/10"
                >
                  Cancelar
                </button>
              )}
            </div>
          )}
        </div>
        )
      })}
      </div>
      </div>
    </details>
  )
}
