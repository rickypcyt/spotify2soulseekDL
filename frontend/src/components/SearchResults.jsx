import AudioPlayer from './AudioPlayer'
import PreviewButton from './PreviewButton'
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { CheckCircle2, ChevronDown, Copy, FolderOpen, Gem, RefreshCw, Zap } from 'lucide-react'
import { apiUrl, requestJson } from '../api/client'
import { toast } from 'react-toastify'
import { Checkbox, Chip } from './ui'
import PlaylistSelectModal from './PlaylistSelectModal'
import SearchActions from './SearchActions'
import FolderBrowserModal from './FolderBrowserModal'
import { FONT_MONO, RESULTS_PER_TRACK, formatResultDuration, formatSize, formatSpeed } from '../constants'
import { extOf, pickBest, pickBestQuality, pickFastest, rankResults, sourceAvailability } from '../utils/resultPicker'
import { fileStem, previewHint, previewStatusLabel, qualityTier, remoteDirectoryOf, splitPath } from '../utils/resultFormat'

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
  trackSelected = false,
  pickedKeys,        // claves `usuario|archivo` marcadas; sin definir = el recomendado
  onTogglePick,      // (key, bestKey) => marca/desmarca un resultado para la descarga
  localPlaylists = [],
  formatFilters = [],
  libraryNames,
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
  // La fuente que se bajaría antes (hueco libre o cola corta, usuario activo, rápida).
  const fastestPick = useMemo(
    () => pickFastest(allResults, presences, formatPref),
    [allResults, presences, formatPref],
  )
  // La de más calidad, independientemente del modo de orden elegido.
  const qualityPick = useMemo(
    () => pickBestQuality(allResults, presences, formatPref, formatFilters),
    [allResults, presences, formatPref, formatFilters],
  )
  const [openSavePlaylistMenu, setOpenSavePlaylistMenu] = useState(null)
  const audioRef = useRef(null)
  // Clic derecho en un resultado: { x, y, res }. «Ir a carpeta» abre folderTarget.
  const [contextMenu, setContextMenu] = useState(null)
  const [folderTarget, setFolderTarget] = useState(null)

  useEffect(() => {
    if (!contextMenu) return undefined
    const close = () => setContextMenu(null)
    const onKey = (event) => {
      if (event.key === 'Escape') close()
    }
    window.addEventListener('pointerdown', close)
    window.addEventListener('scroll', close, true)
    window.addEventListener('resize', close)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('pointerdown', close)
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('resize', close)
      window.removeEventListener('keydown', onKey)
    }
  }, [contextMenu])

  const openFolder = (res) => {
    const directory = remoteDirectoryOf(res.filename)
    if (!res.username || !directory) {
      toast.error('Este resultado no tiene carpeta')
      return
    }
    setContextMenu(null)
    setFolderTarget({ username: res.username, directory, filename: res.filename })
  }

  const copyPath = async (res) => {
    setContextMenu(null)
    try {
      await navigator.clipboard.writeText(res.filename)
      toast.success('Ruta copiada')
    } catch {
      toast.error('No se pudo copiar la ruta')
    }
  }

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
  const isInLibrary = (res) => Boolean(libraryNames?.size) && libraryNames.has(fileStem(res.filename))
  const inLibraryCount = libraryNames?.size ? allResults.filter(isInLibrary).length : 0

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

  // La recomendada, la de mejor calidad y la más rápida van arriba del todo, como filas normales.
  const pinned = [bestPick, qualityPick, fastestPick].filter((res, index, list) => res && list.indexOf(res) === index)
  const results = pinned.length ? [...pinned, ...allResults.filter((res) => !pinned.includes(res))] : allResults
  // Si hay un preview transfiriéndose en este bloque no lo cerramos al
  // completarse la descarga: el reproductor no debe desaparecer mientras
  // se escucha. Un preview ya descargado no fuerza el bloque abierto.
  const hasActivePreview = results.some((res) => {
    const preview = previews[`${res.username}|${res.filename}`]
    return preview && ['encolando', 'descargando'].includes(preview.state)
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
          {inLibraryCount > 0 && (
            <span className="ml-2 text-emerald-400">· {inLibraryCount} ya en tu biblioteca</span>
          )}
        </span>
        <ChevronDown size={14} className="shrink-0 transition-transform duration-150 group-open:rotate-180" />
      </summary>
      <div className="border-t border-line">
      <div className="max-h-[300px] divide-y divide-line overflow-y-auto">
      {results.map((res, i) => {
        const resultDownload = getDownloadForResult(res)
        const activePreview = previews[`${res.username}|${res.filename}`]
        const isThisPreview = Boolean(activePreview)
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
        const isFastest = res === fastestPick
        const isTopQuality = res === qualityPick
        const availability = sourceAvailability(res, presences[res.username])
        const pickKey = `${res.username}|${res.filename}`
        const isPicked = trackSelected && (pickedKeys ? pickedKeys.includes(pickKey) : isBest)
        const inLibrary = isInLibrary(res)
        const duration = formatResultDuration(res)
        const isTransferring = isThisPreview && ['encolando', 'descargando'].includes(activePreview.state)
        return (
        <div
          key={`${res.username || 'unknown'}|${res.filename || res.path || i}|${res.size || 0}`}
          onContextMenu={(event) => {
            event.preventDefault()
            setContextMenu({ x: event.clientX, y: event.clientY, res })
          }}
          className={`relative px-3 py-2.5 transition-colors ${inLibrary
            ? 'border-l-2 border-l-emerald-400 bg-emerald-400/[0.07]'
            : isBest
            ? 'border-l-2 border-l-accent bg-accent/[0.04]'
            : isTopQuality
            ? 'border-l-2 border-l-violet-400/70 bg-violet-400/[0.04]'
            : isFastest
            ? 'border-l-2 border-l-emerald-400/70 bg-emerald-400/[0.04]'
            : isThisPreview
              ? 'bg-surface'
              : 'hover:bg-surface'}`}
        >
          <div className="flex items-start gap-2.5">
            {onTogglePick && (
              <span className="pt-0.5">
                <Checkbox
                  size={16}
                  checked={isPicked}
                  onChange={() => onTogglePick(pickKey, bestPick ? `${bestPick.username}|${bestPick.filename}` : null)}
                  title={isPicked ? 'Quitar de «descargar seleccionadas»' : 'Incluir en «descargar seleccionadas»'}
                />
              </span>
            )}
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
                {inLibrary && (
                  <span
                    className="inline-flex shrink-0 items-center gap-1 rounded border border-emerald-400/40 bg-emerald-400/10 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wider text-emerald-300"
                    title="Ya tienes un archivo con este nombre en la biblioteca"
                  >
                    <CheckCircle2 size={11} /> En tu biblioteca
                  </span>
                )}
                {isBest && !inLibrary && (
                  <span className="shrink-0 pt-0.5 text-[10px] font-medium uppercase tracking-wider text-accent">
                    Recomendado
                  </span>
                )}
                {isTopQuality && !inLibrary && (
                  <span
                    className="inline-flex shrink-0 items-center gap-0.5 pt-0.5 text-[10px] font-medium uppercase tracking-wider text-violet-300"
                    title="La de más calidad entre los usuarios conectados"
                  >
                    <Gem size={10} /> Mejor calidad
                  </span>
                )}
                {isFastest && !inLibrary && (
                  <span
                    className="inline-flex shrink-0 items-center gap-0.5 pt-0.5 text-[10px] font-medium uppercase tracking-wider text-emerald-300"
                    title="La fuente que empezaría antes y bajaría más rápido"
                  >
                    <Zap size={10} fill="currentColor" strokeWidth={0} /> Más rápida
                  </span>
                )}
              </div>
              {folder && (
                <button
                  type="button"
                  onClick={() => openFolder(res)}
                  className="btn-icon mt-0.5 block w-full truncate !p-0 [direction:rtl] text-left text-[11px] text-dim transition-colors hover:text-fg hover:underline"
                  title={`Ir a carpeta: ${folder}`}
                >
                  {folder}
                </button>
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
                {availability && (
                  <span
                    title={availability.title}
                    className={`rounded px-1 py-px text-[10px] ${availability.tone === 'free'
                      ? 'bg-emerald-400/10 text-emerald-300'
                      : availability.tone === 'queue'
                        ? 'bg-amber-400/10 text-amber-300'
                        : 'bg-slate-500/15 text-dim'}`}
                  >
                    {availability.label}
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
                  <span
                    className="text-dim"
                    title={res.freeSlot === false ? 'Tiempo estimado de descarga, sin contar la espera en su cola' : 'Tiempo estimado de descarga'}
                  >
                    ~{eta}{res.freeSlot === false ? ' + cola' : ''}
                  </span>
                )}
              </div>
            </div>

            <div className="flex shrink-0 flex-col items-end gap-1">
              <PreviewButton
                preview={activePreview}
                onStart={() => onStartPreview(res)}
                onCancel={() => onCancelPreview(res)}
                isBest={isBest}
              />
            </div>
          </div>

          {isTransferring && (
            <div className="mt-2">
              <p className="text-[10.5px] text-accent/90" style={{ fontFamily: FONT_MONO }}>
                {previewStatusLabel(activePreview)}
              </p>
              {previewHint(activePreview) && (
                <p className="mt-1 text-[10.5px] leading-snug text-muted">{previewHint(activePreview)}</p>
              )}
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
      {contextMenu && createPortal(
        <div
          role="menu"
          aria-label="Opciones del resultado"
          className="fixed z-[400] w-80 overflow-hidden rounded-xl border border-line-strong bg-surface shadow-[0_18px_48px_rgba(0,0,0,0.6)]"
          style={{
            // Que no se salga de la pantalla por la derecha ni por abajo.
            left: Math.max(8, Math.min(contextMenu.x, window.innerWidth - 328)),
            top: Math.max(8, Math.min(contextMenu.y, window.innerHeight - 230)),
          }}
          onPointerDown={(event) => event.stopPropagation()}
          onContextMenu={(event) => event.preventDefault()}
        >
          <div className="border-b border-line bg-sunken px-4 py-3">
            <p className="truncate text-sm font-medium text-fg" title={contextMenu.res.filename}>
              {splitPath(contextMenu.res.filename || '').base}
            </p>
            <p className="mt-0.5 truncate text-xs text-muted" style={{ fontFamily: FONT_MONO }}>
              {contextMenu.res.username}
            </p>
          </div>
          <div className="p-1.5">
            {[
              {
                icon: FolderOpen,
                iconClass: 'text-accent',
                label: 'Ir a carpeta',
                hint: 'Ver el resto de archivos de esa carpeta',
                onClick: () => openFolder(contextMenu.res),
              },
              {
                icon: Copy,
                iconClass: 'text-muted',
                label: 'Copiar ruta',
                hint: 'Ruta completa del archivo en Soulseek',
                onClick: () => copyPath(contextMenu.res),
              },
            ].map(({ icon: Icon, iconClass, label, hint, onClick }) => (
              <button
                key={label}
                type="button"
                role="menuitem"
                onClick={onClick}
                className="btn-icon flex w-full items-center gap-3.5 !rounded-lg !px-3 !py-2.5 text-left transition-colors hover:bg-surface-2 focus-visible:bg-surface-2"
              >
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-line">
                  <Icon size={18} className={iconClass} />
                </span>
                <span className="min-w-0">
                  <span className="block text-[15px] font-medium text-fg">{label}</span>
                  <span className="block truncate text-xs text-muted">{hint}</span>
                </span>
              </button>
            ))}
          </div>
        </div>,
        document.body,
      )}
      <FolderBrowserModal
        key={folderTarget ? `${folderTarget.username}|${folderTarget.directory}` : 'closed'}
        target={folderTarget}
        onClose={() => setFolderTarget(null)}
        previews={previews}
        onStartPreview={(file, isOrigin) => onStartPreview(file, '', { asTrack: isOrigin })}
        onCancelPreview={onCancelPreview}
        onSavePreview={onSavePreview}
        quickSaveLabel={quickSaveLabel}
        onQuickSavePreview={onQuickSavePreview}
        onDiscardPreview={onDiscardPreview}
        storedFileStreamUrl={storedFileStreamUrl}
      />
    </details>
  )
}
