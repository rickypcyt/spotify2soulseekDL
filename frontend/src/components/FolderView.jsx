import { useEffect, useMemo, useState } from 'react'
import { ArrowLeft, Cloud, Download, Music2, RefreshCw, Youtube } from 'lucide-react'
import { apiUrl, requestJson } from '../api/client'
import { FONT_MONO, formatResultDuration, formatSize } from '../constants'
import FormatBadge from './FormatBadge'
import AudioPlayer from './AudioPlayer'
import PreviewButton from './PreviewButton'
import PlaylistSelectModal from './PlaylistSelectModal'
import { Chip } from './ui'
import InLibraryBadge from './InLibraryBadge'
import { SpotifyLookupPanel } from './SpotifyLookup'
import { EmbedLookupButton, EmbedLookupPanel, YouTubeAutoEmbed, useEmbedLookups } from './EmbedLookup'
import { cachedNotice } from '../hooks/useSavedFolders'
import { extOf } from '../utils/resultPicker'
import { fileStem, previewHint, previewStatusLabel, spotifyGuessFor } from '../utils/resultFormat'

const AUDIO_EXTS = new Set(['mp3', 'flac', 'wav', 'aiff', 'aif', 'm4a', 'aac', 'ogg', 'opus', 'alac', 'ape', 'wv', 'wma'])
const MATCH_BATCH = 40

function fileNameOf(path) {
  return String(path).split(/[\\/]/).pop() || String(path)
}

function Cover({ src }) {
  const [failedSrc, setFailedSrc] = useState(null)
  if (src && src !== failedSrc) {
    return <img src={src} alt="" loading="lazy" onError={() => setFailedSrc(src)} className="h-12 w-12 shrink-0 rounded object-cover" />
  }
  return (
    <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded bg-line text-dim">
      <Music2 size={18} />
    </div>
  )
}

// Vista navegable de una carpeta guardada (Soulseek, YouTube o SoundCloud).
// En Soulseek cada card muestra portada, título y artista (de Spotify, cacheado en el
// backend; si no, del nombre del archivo), el nombre original, y botones para escuchar
// la canción en Spotify, YouTube o SoundCloud con su reproductor.
export default function FolderView({
  source, username, directory, query, folderName = '', localPlaylists = [], downloads, storedFileStreamUrl, libraryNames, onBack, onSearchExternal,
}) {
  const [state, setState] = useState({ loading: true, error: '', files: [] })
  const [reloadKey, setReloadKey] = useState(0)
  const [matches, setMatches] = useState({})
  const [matchesDone, setMatchesDone] = useState(false)
  // Por qué Spotify no pudo comprobar (sin configurar, sin respuesta…); vacío si respondió.
  const [matchError, setMatchError] = useState('')
  const { lookups: embedLookups, toggle: toggleEmbed } = useEmbedLookups()
  const [saveTarget, setSaveTarget] = useState(null) // preview que se va a guardar en otra carpeta
  const [audioRefs] = useState(() => new Map())
  const previews = downloads?.previews || {}
  // Carpeta de la biblioteca por defecto: el nombre de la carpeta guardada.
  // «Artista / Álbum» → «Artista - Álbum» (una sola carpeta, sin subcarpetas).
  const defaultLibraryFolder = (folderName || String(directory || '').split(/[\\/]/).filter(Boolean).pop() || '')
    .split(/\s*[\\/]\s*/).filter(Boolean).join(' - ').trim()

  useEffect(() => {
    let cancelled = false
    const loadFolder = async () => {
      setState({ loading: true, error: '', files: [] })
      try {
        let data
        if (source === 'soulseek') {
          data = await requestJson('/api/soulseek/users/directory', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username, directory }),
          })
          if (cancelled) return
          setState({
            loading: false,
            error: '',
            files: data.files || [],
            cached: data.cached ? { at: data.cachedAt, reason: data.offlineError } : null,
          })
        } else if (source === 'youtube' || source === 'soundcloud') {
          data = await requestJson(`/api/${source}/search?q=${encodeURIComponent(query)}`)
          if (!cancelled) setState({ loading: false, error: '', files: data.results || [] })
        } else {
          setState({ loading: false, error: 'Tipo de carpeta desconocido', files: [] })
        }
      } catch (err) {
        if (!cancelled) setState({ loading: false, error: err.message, files: [] })
      }
    }
    loadFolder()
    return () => { cancelled = true }
  }, [source, username, directory, query, reloadKey])

  // Soulseek: solo audio, con artista/título deducidos del nombre del archivo.
  const tracks = useMemo(() => {
    if (source !== 'soulseek') return []
    return state.files
      .filter((file) => AUDIO_EXTS.has(extOf(file)))
      .map((file) => ({ file, guess: spotifyGuessFor(file.filename) }))
  }, [source, state.files])
  const otherCount = source === 'soulseek' ? state.files.length - tracks.length : 0

  // Portada, título y artista desde Spotify, por tandas; el backend recuerda las respuestas.
  // Sin Spotify configurado se queda con los nombres de los archivos.
  useEffect(() => {
    if (!tracks.length) return undefined
    let cancelled = false
    setMatches({})
    setMatchesDone(false)
    setMatchError('')
    const items = tracks
      .filter((track) => track.guess)
      .map((track) => ({
        id: track.file.filename,
        artist: track.guess.artist || '',
        title: track.guess.title,
        artist_guess: Boolean(track.guess.artistGuess),
      }))
    const run = async () => {
      for (let start = 0; start < items.length && !cancelled; start += MATCH_BATCH) {
        try {
          const data = await requestJson('/api/spotify/match-tracks', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ tracks: items.slice(start, start + MATCH_BATCH) }),
          })
          if (cancelled) return
          setMatches((previous) => ({ ...previous, ...(data.matches || {}) }))
          if (data.error) {
            setMatchError(data.error)
            return
          }
        } catch (error) {
          if (!cancelled) setMatchError(error?.message || 'Spotify no respondió.')
          return
        }
      }
    }
    // Al terminar (o fallar), lo que no esté en Spotify pasa a YouTube.
    run().finally(() => { if (!cancelled) setMatchesDone(true) })
    return () => { cancelled = true }
  }, [tracks])

  const audioRefFor = (key) => {
    if (!audioRefs.has(key)) audioRefs.set(key, { current: null })
    return audioRefs.get(key)
  }
  const stopAudio = (key) => {
    const audio = audioRefFor(key).current
    audio?.pause()
    audio?.removeAttribute('src')
    audio?.load()
  }
  // Al guardar se usan los datos de Spotify (título, artista, portada) para las etiquetas.
  const savePreview = (preview, folder) => {
    const match = matches[preview.filename]
    const guess = spotifyGuessFor(preview.filename)
    stopAudio(`${preview.username}|${preview.filename}`)
    downloads.savePreviewToLibrary({
      ...preview,
      trackName: match?.track_name || guess?.title || preview.trackName,
      artists: match?.artists || guess?.artist || preview.artists,
      coverUrl: match?.cover_url || preview.coverUrl,
    }, folder)
  }
  const isInLibrary = (file) => Boolean(libraryNames?.size) && libraryNames.has(fileStem(file.filename))
  const inLibraryCount = tracks.filter(({ file }) => isInLibrary(file)).length
  // «Descargar todas» se salta lo que ya está en la biblioteca.
  const pendingTracks = tracks.filter(({ file }) => {
    const preview = previews[`${file.username}|${file.filename}`]
    return !file.isLocked && !isInLibrary(file) && (!preview || preview.error)
  })
  const downloadAll = () => pendingTracks.forEach(({ file }) => downloads.startPreview(file, -1))

  const folderLabel = source === 'soulseek'
    ? directory.split(/[\\/]/).filter(Boolean).slice(-2).join(' / ')
    : query

  const SourceIcon = source === 'youtube' ? Youtube : source === 'soundcloud' ? Cloud : null

  return (
    <div className="flex min-h-0 flex-col gap-4">
      {/* Header con botón atrás */}
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={onBack}
          className="btn-icon flex h-9 w-9 items-center justify-center rounded-lg border border-line text-muted hover:text-fg"
          title="Volver a carpetas"
        >
          <ArrowLeft size={16} />
        </button>
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-lg font-semibold text-fg" title={directory || query}>{folderLabel}</h2>
          <p className="text-xs text-muted">
            {source === 'soulseek' ? `@${username}` : `${source === 'youtube' ? 'YouTube' : 'SoundCloud'}`}
            {inLibraryCount > 0 && (
              <span className="ml-2 text-emerald-400">
                · {inLibraryCount === tracks.length ? 'todo en tu biblioteca' : `${inLibraryCount} de ${tracks.length} en tu biblioteca`}
              </span>
            )}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setReloadKey((key) => key + 1)}
          disabled={state.loading}
          title="Volver a cargar"
          aria-label="Volver a cargar la carpeta"
          className="btn-icon flex h-9 w-9 items-center justify-center rounded-lg !p-0 text-muted hover:text-fg disabled:opacity-40"
        >
          <RefreshCw size={16} />
        </button>
        {downloads && pendingTracks.length > 0 && !state.loading && (
          <button
            type="button"
            onClick={downloadAll}
            title="Descargar todas las canciones de la carpeta"
            className="flex shrink-0 items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-xs font-medium text-muted transition-colors hover:border-accent/60 hover:text-accent"
          >
            <Download size={14} />
            Descargar todas ({pendingTracks.length})
          </button>
        )}
        {SourceIcon && <SourceIcon size={20} className="text-accent" />}
      </div>

      {/* Estado de carga/error */}
      {state.loading && <p className="text-sm text-muted">Cargando…</p>}
      {state.error && <p className="text-sm text-red-300">Error: {state.error}</p>}
      {state.cached && <p className="text-sm text-amber-300">{cachedNotice(state.cached)}</p>}
      {!state.loading && !state.error && (source === 'soulseek' ? tracks.length === 0 : state.files.length === 0) && (
        <p className="text-sm text-muted">No se encontraron archivos.</p>
      )}

      {/* Soulseek */}
      {!state.loading && !state.error && tracks.length > 0 && (
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2 xl:grid-cols-3">
          {tracks.map(({ file, guess }) => {
            const key = file.filename
            const match = matches[key]
            const original = fileNameOf(file.filename)
            const title = match?.track_name || guess?.title || original
            const artist = match?.artists || guess?.artist || ''
            const searchText = [artist, title].filter(Boolean).join(' ')
            const duration = formatResultDuration(file)
            const ext = extOf(file).toUpperCase()
            const embeds = embedLookups[key] || {}
            const previewKey = `${file.username}|${file.filename}`
            const preview = previews[previewKey]
            const transferring = preview && ['encolando', 'descargando'].includes(preview.state)
            const inLibrary = isInLibrary(file) || Boolean(preview?.savedPath)
            return (
              <div
                key={key}
                className={`rounded-lg border p-3 transition-colors ${inLibrary
                  ? 'border-emerald-400/30 bg-emerald-400/[0.04] hover:border-emerald-400/50'
                  : 'border-line bg-sunken hover:border-line-strong'}`}
              >
                <div className="mb-2 flex gap-3">
                  <Cover src={match?.cover_url} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-fg" title={title}>{title}</p>
                    <p className="truncate text-xs text-muted" title={artist}>
                      {artist || 'Artista desconocido'}
                      {match?.album ? ` · ${match.album}` : ''}
                    </p>
                    <p className="truncate text-[10.5px] text-dim" style={{ fontFamily: FONT_MONO }} title={file.filename}>
                      {original}
                    </p>
                  </div>
                  {inLibrary && <InLibraryBadge className="self-start" />}
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <FormatBadge ext={ext} size="sm" />
                  <span className="text-[10.5px] text-muted tabular-nums" style={{ fontFamily: FONT_MONO }}>
                    {[duration, file.size ? formatSize(file.size) : null].filter(Boolean).join(' · ')}
                  </span>
                  <div className="flex-1" />
                  {downloads && (
                    <PreviewButton
                      preview={preview}
                      onStart={() => downloads.startPreview(file, -1)}
                      onCancel={() => downloads.cancelPreview(file)}
                      disabled={file.isLocked}
                    />
                  )}
                  <EmbedLookupButton source="youtube" lookup={embeds.youtube} onToggle={() => toggleEmbed(key, 'youtube', searchText)} prefetchText={searchText} />
                  <EmbedLookupButton source="soundcloud" lookup={embeds.soundcloud} onToggle={() => toggleEmbed(key, 'soundcloud', searchText)} prefetchText={searchText} />
                </div>
                {transferring && (
                  <div className="mt-2">
                    <p className="text-[10.5px] text-accent/90" style={{ fontFamily: FONT_MONO }}>{previewStatusLabel(preview)}</p>
                    {previewHint(preview) && <p className="mt-1 text-[10.5px] leading-snug text-muted">{previewHint(preview)}</p>}
                  </div>
                )}
                {preview?.state === 'completado' && preview.path && (
                  <div className="mt-2">
                    <AudioPlayer
                      audioRef={audioRefFor(previewKey)}
                      size="sm"
                      src={preview.savedPath && storedFileStreamUrl
                        ? storedFileStreamUrl('downloads', preview.savedPath)
                        : apiUrl(`/api/preview/stream?path=${encodeURIComponent(preview.path)}`)}
                    />
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {preview.savedPath ? (
                        <Chip tone="teal">guardado · {preview.savedPath}</Chip>
                      ) : (
                        <>
                          {defaultLibraryFolder && (
                            <button
                              type="button"
                              onClick={() => savePreview(preview, defaultLibraryFolder)}
                              className="max-w-56 truncate rounded border border-[#1DB954]/50 px-2 py-1 text-[11px] font-medium text-[#1DB954] transition-colors hover:bg-[#1DB954]/10"
                            >
                              Guardar en {defaultLibraryFolder}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setSaveTarget(preview)}
                            className="rounded border border-[#FFFFFF]/40 px-2 py-1 text-[11px] font-medium text-[#FFFFFF] transition-colors hover:bg-[#FFFFFF]/10"
                          >
                            Guardar en…
                          </button>
                          <button
                            type="button"
                            onClick={() => { stopAudio(previewKey); downloads.discardActivePreview(preview) }}
                            className="rounded border border-muted/40 px-2 py-1 text-[11px] text-muted transition-colors hover:border-muted hover:text-fg"
                          >
                            descartar
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                )}
                {preview?.state === 'offline' && <div className="mt-2"><Chip tone="amber">usuario offline · inténtalo más tarde</Chip></div>}
                {preview?.state === 'no_disponible' && <div className="mt-2"><Chip tone="amber">usuario no disponible</Chip></div>}
                {preview?.state === 'error' && <div className="mt-2"><Chip tone="coral">error · {preview.error}</Chip></div>}
                {/* Automático: Spotify si está; si no, YouTube (salvo que ya se abrió a mano). */}
                {match?.track_key ? (
                  <SpotifyLookupPanel lookup={{ status: 'ok', data: match }} />
                ) : (match === null || matchesDone) && !embeds.youtube ? (
                  <YouTubeAutoEmbed
                    text={searchText}
                    reason={match === null ? 'No está en Spotify' : matchError ? 'Spotify no disponible' : 'Sin comprobar en Spotify'}
                    reasonTitle={match === null ? undefined : matchError || undefined}
                    onOpenSearch={onSearchExternal ? () => onSearchExternal('youtube', searchText) : undefined}
                  />
                ) : null}
                <EmbedLookupPanel
                  source="youtube"
                  lookup={embeds.youtube}
                  onOpenSearch={onSearchExternal ? () => onSearchExternal('youtube', searchText) : undefined}
                />
                <EmbedLookupPanel
                  source="soundcloud"
                  lookup={embeds.soundcloud}
                  onOpenSearch={onSearchExternal ? () => onSearchExternal('soundcloud', searchText) : undefined}
                />
              </div>
            )
          })}
        </div>
      )}
      {!state.loading && otherCount > 0 && (
        <p className="text-[11px] text-dim">
          + {otherCount} archivo{otherCount === 1 ? '' : 's'} que no {otherCount === 1 ? 'es' : 'son'} audio (portadas, .cue, .log…)
        </p>
      )}

      {/* YouTube / SoundCloud */}
      {!state.loading && !state.error && source !== 'soulseek' && state.files.length > 0 && (
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2 xl:grid-cols-3">
          {state.files.map((item, index) => (
            <div key={item.id || item.url || index} className="rounded-lg border border-line bg-sunken p-3 transition-colors hover:border-line-strong">
              <div className="flex gap-3">
                <Cover src={item.thumbnail} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-fg" title={item.title}>{item.title}</p>
                  <p className="truncate text-xs text-muted">
                    {[item.channel, formatResultDuration(item)].filter(Boolean).join(' · ')}
                  </p>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      <PlaylistSelectModal
        open={Boolean(saveTarget)}
        playlists={localPlaylists}
        title="Guardar en…"
        subtitle="Carpeta de la biblioteca donde guardar la canción"
        allowCreate
        allowEmpty={false}
        onClose={() => setSaveTarget(null)}
        onSelect={(folder) => {
          const preview = saveTarget
          setSaveTarget(null)
          if (preview && folder) savePreview(preview, folder)
        }}
      />
    </div>
  )
}
