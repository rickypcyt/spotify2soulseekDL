import { ArrowRight, ExternalLink, ImageOff, LoaderCircle, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { apiUrl } from '../api/client'

const FIELDS = [
  ['title', 'Título'],
  ['artist', 'Artista'],
  ['album', 'Álbum'],
  ['album_artist', 'Artista del álbum'],
  ['track_number', 'Nº de pista'],
  ['date', 'Fecha'],
  ['genre', 'Género'],
  ['isrc', 'ISRC'],
  ['label', 'Sello'],
  ['remixer', 'Remixer'],
]

const same = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase()

/**
 * Vista previa de la metadata de Spotify antes de escribirla: tags actuales del
 * archivo frente a los propuestos. Nada se guarda hasta pulsar «Aplicar».
 *
 * review: { path, loading, error, data: { before, after, cover_url, spotify_url, track_key } }
 */
export default function MetadataReviewModal({ review, onClose, onAccept }) {
  const [replaceCover, setReplaceCover] = useState(false)
  const [saving, setSaving] = useState(false)
  const open = Boolean(review)
  const data = review?.data

  useEffect(() => {
    setReplaceCover(false)
    setSaving(false)
  }, [review?.path, data?.track_key])

  useEffect(() => {
    if (!open) return undefined
    const onKey = (event) => {
      if (event.key === 'Escape' && !saving) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, saving, onClose])

  if (!open) return null

  const fileName = review.path.split('/').pop() || review.path
  const before = data?.before || {}
  const after = data?.after || {}
  const rows = FIELDS.filter(([key]) => before[key] || after[key])
  const changes = rows.filter(([key]) => after[key] && !same(before[key], after[key])).length
  const currentCover = apiUrl(`/api/library/cover?path=${encodeURIComponent(review.path)}`)
  const coverChanges = Boolean(data?.cover_url) && (!before.has_cover || replaceCover)

  const accept = async () => {
    setSaving(true)
    try {
      await onAccept({ path: review.path, trackKey: data.track_key, replaceCover })
    } finally {
      setSaving(false)
    }
  }

  return createPortal(
    <div
      className="fixed inset-0 z-[320] flex items-end justify-center bg-[#000000]/70 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={saving ? undefined : onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Revisar metadata de Spotify"
        className="flex max-h-[92vh] w-full flex-col overflow-hidden rounded-t-2xl border border-line bg-surface shadow-[0_24px_64px_rgba(0,0,0,0.6)] sm:max-w-3xl sm:rounded-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 border-b border-line px-5 py-4">
          <div className="min-w-0">
            <h2 className="text-lg font-semibold text-fg">Metadata de Spotify</h2>
            <p className="mt-0.5 truncate text-xs text-muted" title={review.path}>{fileName}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            aria-label="Cerrar"
            className="btn-icon flex h-9 w-9 shrink-0 items-center justify-center rounded-lg !p-0 text-muted transition-colors hover:bg-line hover:text-fg"
          >
            <X size={18} />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {review.loading && (
            <p className="flex items-center gap-2 py-10 text-sm text-muted">
              <LoaderCircle size={16} className="animate-spin text-accent" /> Buscando la canción en Spotify…
            </p>
          )}
          {review.error && (
            <p className="rounded-lg border border-red-400/40 bg-red-400/10 px-4 py-3 text-sm text-red-200">
              No se pudo buscar la metadata: {review.error}
            </p>
          )}
          {data && (
            <>
              {/* Portadas: actual → Spotify */}
              <div className="mb-4 flex items-center gap-4">
                <Cover src={before.has_cover ? currentCover : ''} label="Actual" />
                <ArrowRight size={18} className="shrink-0 text-dim" />
                <Cover src={data.cover_url} label="Spotify" highlight={coverChanges} />
                <div className="min-w-0 flex-1 text-sm">
                  {data.spotify_url && (
                    <a
                      href={data.spotify_url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 text-accent hover:underline"
                    >
                      Ver en Spotify <ExternalLink size={13} />
                    </a>
                  )}
                  <p className="mt-1 text-xs text-muted">
                    {changes === 0 ? 'Los tags ya coinciden con Spotify.' : `${changes} ${changes === 1 ? 'campo cambia' : 'campos cambian'}.`}
                  </p>
                  {before.has_cover && data.cover_url && (
                    <label className="mt-2 flex cursor-pointer items-center gap-2 text-xs text-muted">
                      <input
                        type="checkbox"
                        checked={replaceCover}
                        onChange={(event) => setReplaceCover(event.target.checked)}
                        className="accent-[rgb(var(--c-accent))]"
                      />
                      Reemplazar también la portada
                    </label>
                  )}
                </div>
              </div>

              <div className="overflow-hidden rounded-lg border border-line">
                <div className="grid grid-cols-[7.5rem_minmax(0,1fr)_minmax(0,1fr)] bg-sunken px-3 py-2 text-[11px] font-medium uppercase tracking-wider text-dim">
                  <span>Campo</span>
                  <span>Antes</span>
                  <span>Después</span>
                </div>
                {rows.map(([key, label]) => {
                  const changed = after[key] && !same(before[key], after[key])
                  return (
                    <div
                      key={key}
                      className={`grid grid-cols-[7.5rem_minmax(0,1fr)_minmax(0,1fr)] gap-x-3 border-t border-line px-3 py-2 text-sm ${changed ? 'bg-accent/[0.06]' : ''}`}
                    >
                      <span className="text-xs leading-5 text-muted">{label}</span>
                      <span className={`break-words ${changed ? 'text-muted line-through decoration-red-400/60' : 'text-fg'}`}>
                        {before[key] || <span className="text-dim no-underline">—</span>}
                      </span>
                      <span className={`break-words ${changed ? 'font-medium text-accent' : 'text-fg'}`}>
                        {after[key] || <span className="text-dim">{before[key] ? 'sin cambios' : '—'}</span>}
                      </span>
                    </div>
                  )
                })}
              </div>
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="rounded-lg border border-line px-4 py-2 text-sm text-muted transition-colors hover:border-line-strong hover:text-fg disabled:opacity-50"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={accept}
            disabled={!data || saving || (changes === 0 && !coverChanges)}
            className="flex items-center gap-2 rounded-lg bg-accent px-4 py-2 text-sm font-medium text-surface transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {saving && <LoaderCircle size={14} className="animate-spin" />}
            Aplicar cambios
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}

function Cover({ src, label, highlight = false }) {
  const [broken, setBroken] = useState(false)
  useEffect(() => setBroken(false), [src])
  return (
    <figure className="shrink-0 text-center">
      <div className={`h-20 w-20 overflow-hidden rounded-lg border bg-line ${highlight ? 'border-accent' : 'border-line'}`}>
        {src && !broken ? (
          <img src={src} alt={`Portada ${label.toLowerCase()}`} className="h-full w-full object-cover" onError={() => setBroken(true)} />
        ) : (
          <span className="flex h-full w-full items-center justify-center text-dim"><ImageOff size={20} /></span>
        )}
      </div>
      <figcaption className="mt-1 text-[11px] text-muted">{label}</figcaption>
    </figure>
  )
}
