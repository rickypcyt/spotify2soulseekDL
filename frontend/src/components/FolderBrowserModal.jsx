import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Bookmark, BookmarkCheck, FolderOpen, Loader2, RefreshCw, X } from 'lucide-react'
import AudioPlayer from './AudioPlayer'
import PreviewButton from './PreviewButton'
import { SpotifyLookupButton, SpotifyLookupPanel, useSpotifyLookups } from './SpotifyLookup'
import { Chip } from './ui'
import InLibraryBadge from './InLibraryBadge'
import { apiUrl, requestJson } from '../api/client'
import { FONT_MONO, formatResultDuration, formatSize } from '../constants'
import { extOf } from '../utils/resultPicker'
import FormatBadge from './FormatBadge'
import { cachedNotice, removeFolder, saveFolder, useSavedFolders } from '../hooks/useSavedFolders'
import { fileStem, previewHint, previewStatusLabel, qualityTier } from '../utils/resultFormat'

const AUDIO_EXTS = new Set(['mp3', 'flac', 'wav', 'aiff', 'aif', 'm4a', 'aac', 'ogg', 'opus', 'alac', 'ape', 'wv', 'wma'])


function fileNameOf(path) {
  return String(path).split(/[\\/]/).pop() || String(path)
}
// «Ir a carpeta»: lista la carpeta del usuario de Soulseek donde está un resultado,
// para ver el álbum entero y descargar/escuchar otros archivos de ahí.
// target: { username, directory, filename (el resultado de origen) }.
// El padre le pone key por carpeta: al cambiar de carpeta el estado empieza de cero.
export default function FolderBrowserModal({
  target,
  onClose,
  previews = {},
  onStartPreview,
  onCancelPreview,
  onSavePreview,
  quickSaveLabel,
  onQuickSavePreview,
  onDiscardPreview,
  storedFileStreamUrl,
  libraryNames,
}) {
  const [state, setState] = useState({ loading: true, error: '', files: [], locked: false })
  const [reloadKey, setReloadKey] = useState(0)
  const { folders: savedFolders } = useSavedFolders()
  // Un ref por archivo (AudioPlayer necesita un objeto ref, no una función).
  const [audioRefs] = useState(() => new Map())
  const { lookups: spotifyLookups, toggle: toggleSpotify } = useSpotifyLookups()

  useEffect(() => {
    if (!target) return undefined
    let cancelled = false
    requestJson('/api/soulseek/users/directory', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: target.username, directory: target.directory }),
    })
      .then((data) => {
        if (!cancelled) {
          setState({
            loading: false,
            error: '',
            files: data.files || [],
            locked: Boolean(data.locked),
            cached: data.cached ? { at: data.cachedAt, reason: data.offlineError } : null,
          })
        }
      })
      .catch((err) => {
        if (!cancelled) setState({ loading: false, error: err.message, files: [], locked: false })
      })
    return () => {
      cancelled = true
    }
  }, [target, reloadKey])

  useEffect(() => {
    if (!target) return undefined
    const onKey = (event) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [target, onClose])

  if (!target) return null

  const audioFiles = state.files.filter((file) => AUDIO_EXTS.has(extOf(file)))
  const otherCount = state.files.length - audioFiles.length
  const isInLibrary = (file) => Boolean(libraryNames?.size) && libraryNames.has(fileStem(file.filename))
  const inLibraryCount = audioFiles.filter(isInLibrary).length
  const folderLabel = target.directory.split(/[\\/]/).filter(Boolean).slice(-2).join(' / ')
  const saved = savedFolders.some((folder) => folder.username === target.username && folder.directory === target.directory)
  const toggleSaved = () => {
    if (saved) {
      removeFolder(target)
    } else {
      saveFolder({ username: target.username, directory: target.directory, name: folderLabel })
    }
  }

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

  return createPortal(
    <div
      className="fixed inset-0 z-[300] flex items-end justify-center bg-[#000000]/70 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Carpeta de ${target.username}`}
        className="flex max-h-[90vh] w-full flex-col overflow-hidden rounded-t-2xl border border-line bg-surface shadow-[0_24px_64px_rgba(0,0,0,0.6)] sm:max-w-3xl sm:rounded-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 border-b border-line px-6 pb-4 pt-5">
          <div className="min-w-0">
            <h2 className="flex items-center gap-2 text-lg font-semibold text-fg">
              <FolderOpen size={18} className="shrink-0 text-accent" />
              <span className="truncate" title={target.directory}>{folderLabel || target.directory}</span>
            </h2>
            <p className="mt-1 truncate text-xs text-muted" style={{ fontFamily: FONT_MONO }} title={target.directory}>
              {target.username} · {target.directory}
            </p>
            {inLibraryCount > 0 && (
              <p className="mt-1 text-xs text-emerald-400">
                {inLibraryCount === audioFiles.length ? 'Todo en tu biblioteca' : `${inLibraryCount} de ${audioFiles.length} ya en tu biblioteca`}
              </p>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={toggleSaved}
              aria-pressed={saved}
              title={saved ? 'Quitar de Carpetas guardadas' : 'Guardar esta carpeta para volver luego'}
              className={`btn-icon flex h-9 items-center gap-1.5 rounded-lg !px-2.5 text-xs font-medium transition-colors hover:bg-line ${saved ? 'text-accent' : 'text-muted hover:text-fg'}`}
            >
              {saved ? <BookmarkCheck size={16} /> : <Bookmark size={16} />}
              <span className="hidden sm:inline">{saved ? 'Guardada' : 'Guardar carpeta'}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setState({ loading: true, error: '', files: [], locked: false })
                setReloadKey((key) => key + 1)
              }}
              disabled={state.loading}
              aria-label="Volver a cargar la carpeta"
              title="Volver a cargar"
              className="btn-icon flex h-9 w-9 items-center justify-center rounded-lg !p-0 text-muted transition-colors hover:bg-line hover:text-fg disabled:opacity-40"
            >
              <RefreshCw size={16} />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Cerrar"
              className="btn-icon flex h-9 w-9 items-center justify-center rounded-lg !p-0 text-muted transition-colors hover:bg-line hover:text-fg"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto">
          {state.loading && (
            <p className="flex items-center gap-2 px-6 py-8 text-sm text-muted">
              <Loader2 size={16} className="animate-spin text-accent" />
              Pidiendo la carpeta a {target.username}… (puede tardar unos segundos)
            </p>
          )}
          {state.error && (
            <div className="px-6 py-6">
              <Chip tone="coral">{state.error}</Chip>
            </div>
          )}
          {state.cached && (
            <div className="px-6 pt-4">
              <Chip tone="amber">{cachedNotice(state.cached)}</Chip>
            </div>
          )}
          {!state.loading && !state.error && audioFiles.length === 0 && (
            <p className="px-6 py-8 text-sm text-muted">
              {state.locked ? 'Esta carpeta está bloqueada: el usuario solo la comparte con amigos.' : 'No hay archivos de audio en esta carpeta.'}
            </p>
          )}
          <div className="divide-y divide-line">
            {audioFiles.map((file) => {
              const key = `${file.username}|${file.filename}`
              const preview = previews[key]
              const isOrigin = file.filename === target.filename
              const quality = qualityTier(file)
              const ext = extOf(file)
              const duration = formatResultDuration(file)
              const transferring = preview && ['encolando', 'descargando'].includes(preview.state)
              const inLibrary = isInLibrary(file) || Boolean(preview?.savedPath)
              return (
                <div
                  key={key}
                  className={`px-6 py-2.5 transition-colors ${isOrigin ? 'border-l-2 border-l-accent bg-accent/[0.04]' : inLibrary ? 'border-l-2 border-l-emerald-400/60 bg-emerald-400/[0.04]' : preview ? 'bg-surface-2' : 'hover:bg-surface-2'}`}
                >
                  <div className="flex items-start gap-2.5">
                    <div className={`flex w-16 shrink-0 flex-col items-center gap-1 pt-0.5 leading-tight ${quality.text}`} style={{ fontFamily: FONT_MONO }} title={quality.label}>
                      <FormatBadge ext={ext} size="lg" className="w-full" />
                      <span className="block text-[10px] opacity-75">{quality.sub}</span>
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="break-words [overflow-wrap:anywhere] text-[13px] font-medium leading-snug text-fg" title={file.filename}>
                        {fileNameOf(file.filename)}
                      </p>
                      <p className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-muted tabular-nums" style={{ fontFamily: FONT_MONO }}>
                        {file.size ? <span>{formatSize(file.size)}</span> : null}
                        {duration && <span>{duration}</span>}
                        {inLibrary && <InLibraryBadge />}
                        {isOrigin && <span className="text-accent">resultado de la búsqueda</span>}
                        {file.isLocked && <span className="text-amber-300">bloqueado</span>}
                      </p>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      <PreviewButton
                        preview={preview}
                        onStart={() => onStartPreview(file, isOrigin)}
                        onCancel={() => onCancelPreview(file)}
                        disabled={file.isLocked}
                      />
                      <SpotifyLookupButton lookup={spotifyLookups[key]} onToggle={() => toggleSpotify(key, file.filename)} />
                    </div>
                  </div>

                  <SpotifyLookupPanel lookup={spotifyLookups[key]} />

                  {transferring && (
                    <div className="mt-2">
                      <p className="text-[10.5px] text-accent/90" style={{ fontFamily: FONT_MONO }}>{previewStatusLabel(preview)}</p>
                      {previewHint(preview) && <p className="mt-1 text-[10.5px] leading-snug text-muted">{previewHint(preview)}</p>}
                    </div>
                  )}
                  {preview?.state === 'completado' && preview.path && (
                    <div className="mt-2">
                      <AudioPlayer
                        audioRef={audioRefFor(key)}
                        size="sm"
                        src={preview.savedPath
                          ? storedFileStreamUrl('downloads', preview.savedPath)
                          : apiUrl(`/api/preview/stream?path=${encodeURIComponent(preview.path)}`)}
                      />
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {preview.savedPath ? (
                          <Chip tone="teal">guardado · {preview.savedPath}</Chip>
                        ) : (
                          <>
                            {quickSaveLabel && (
                              <button
                                type="button"
                                onClick={() => { stopAudio(key); onQuickSavePreview(preview) }}
                                className="max-w-56 truncate rounded border border-[#1DB954]/50 px-2 py-1 text-[11px] font-medium text-[#1DB954] transition-colors hover:bg-[#1DB954]/10"
                              >
                                Guardar en {quickSaveLabel}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => { stopAudio(key); onSavePreview(preview) }}
                              className="rounded border border-[#FFFFFF]/40 px-2 py-1 text-[11px] font-medium text-[#FFFFFF] transition-colors hover:bg-[#FFFFFF]/10"
                            >
                              Guardar en biblioteca
                            </button>
                            <button
                              type="button"
                              onClick={() => { stopAudio(key); onDiscardPreview(preview) }}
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
                </div>
              )
            })}
          </div>
          {!state.loading && otherCount > 0 && (
            <p className="px-6 py-3 text-[11px] text-dim">
              + {otherCount} archivo{otherCount === 1 ? '' : 's'} que no {otherCount === 1 ? 'es' : 'son'} audio (portadas, .cue, .log…)
            </p>
          )}
        </div>
      </div>
    </div>,
    document.body,
  )
}
