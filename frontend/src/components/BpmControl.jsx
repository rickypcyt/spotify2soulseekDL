import { Activity, Check, LoaderCircle, Pointer, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { FONT_MONO } from '../constants'

const TAP_RESET_MS = 2000
const TAP_MIN = 4

function formatBpm(value) {
  const number = Number(value)
  if (!number) return ''
  return Number.isInteger(number) ? String(number) : number.toFixed(1)
}

// Tempo medio de los golpes: (último - primero) / intervalos, más estable que promediar uno a uno.
function tapTempo(taps) {
  if (taps.length < 2) return 0
  const span = taps[taps.length - 1] - taps[0]
  return span > 0 ? Math.round((60000 * (taps.length - 1) / span) * 10) / 10 : 0
}

const SMALL_BUTTON = 'flex h-8 items-center justify-center gap-1.5 rounded-lg border border-line px-2.5 text-xs text-muted transition-colors hover:bg-line hover:text-fg disabled:pointer-events-none disabled:opacity-40'

/**
 * BPM de la canción: calcularlo (Deezer o análisis del audio), corregir la mitad o el
 * doble, escribirlo a mano o marcarlo con golpes (tap tempo).
 */
export default function BpmControl({ path, bpm, onSync, onUpdate }) {
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const [taps, setTaps] = useState([])
  const resetTimer = useRef(null)
  const current = Number(bpm) || 0

  useEffect(() => () => clearTimeout(resetTimer.current), [])

  const run = async (action) => {
    setBusy(true)
    try {
      await action()
    } finally {
      setBusy(false)
    }
  }

  const save = (value) => run(() => onUpdate(path, Math.round(value * 100) / 100))

  const tap = () => {
    const now = performance.now()
    setTaps((previous) => {
      const last = previous[previous.length - 1]
      const next = last && now - last < TAP_RESET_MS ? [...previous, now] : [now]
      return next.slice(-16)
    })
    clearTimeout(resetTimer.current)
    resetTimer.current = setTimeout(() => setTaps([]), TAP_RESET_MS * 3)
  }

  const tapped = tapTempo(taps)
  const tapReady = taps.length >= TAP_MIN && tapped >= 30 && tapped <= 300

  const submitDraft = (event) => {
    event.preventDefault()
    const value = Number(String(draft).replace(',', '.'))
    if (!value || value < 30 || value > 300) return
    setEditing(false)
    save(value)
  }

  return (
    <div className="rounded-lg border border-line bg-sunken/40 p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs uppercase tracking-wide text-dim">BPM</span>
        {editing ? (
          <form onSubmit={submitDraft} className="flex items-center gap-1">
            <input
              autoFocus
              inputMode="decimal"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => event.key === 'Escape' && setEditing(false)}
              aria-label="BPM"
              className="h-8 w-20 rounded-md border border-line bg-surface px-2 text-right text-sm text-fg outline-none focus:border-accent"
              style={{ fontFamily: FONT_MONO }}
            />
            <button type="submit" aria-label="Guardar BPM" className="btn-icon !p-1 text-accent"><Check size={16} /></button>
            <button type="button" onClick={() => setEditing(false)} aria-label="Cancelar" className="btn-icon !p-1 text-muted hover:text-fg"><X size={16} /></button>
          </form>
        ) : (
          <button
            type="button"
            onClick={() => { setDraft(formatBpm(current)); setEditing(true) }}
            disabled={busy}
            title="Escribir el BPM a mano"
            className="btn-icon !p-0 text-2xl font-bold tabular-nums text-fg hover:text-accent"
            style={{ fontFamily: FONT_MONO }}
          >
            {busy ? <LoaderCircle size={20} className="animate-spin text-muted" /> : (formatBpm(current) || '—')}
          </button>
        )}
      </div>

      <div className="mt-2 grid grid-cols-4 gap-1.5">
        <button type="button" onClick={() => run(() => onSync(path))} disabled={busy} title="Buscar en Deezer o analizar el audio" className={`${SMALL_BUTTON} col-span-2`}>
          <Activity size={13} /> Calcular
        </button>
        <button type="button" onClick={() => save(current / 2)} disabled={busy || !current || current / 2 < 30} title="Es la mitad (p. ej. 174 → 87)" className={SMALL_BUTTON} style={{ fontFamily: FONT_MONO }}>
          ÷2
        </button>
        <button type="button" onClick={() => save(current * 2)} disabled={busy || !current || current * 2 > 300} title="Es el doble (p. ej. 87 → 174)" className={SMALL_BUTTON} style={{ fontFamily: FONT_MONO }}>
          ×2
        </button>
      </div>

      <div className="mt-1.5 flex gap-1.5">
        <button
          type="button"
          onClick={tap}
          disabled={busy}
          title="Pulsa al ritmo de la canción (al menos 4 veces)"
          className={`${SMALL_BUTTON} flex-1 select-none active:bg-accent/20`}
        >
          <Pointer size={13} />
          {taps.length === 0 ? 'Tap tempo' : taps.length < TAP_MIN ? `Sigue… (${taps.length})` : <span style={{ fontFamily: FONT_MONO }}>{formatBpm(tapped)}</span>}
        </button>
        {tapReady && (
          <button
            type="button"
            onClick={() => { setTaps([]); save(Math.round(tapped)) }}
            disabled={busy}
            title="Guardar el tempo marcado (redondeado)"
            className="flex h-8 items-center gap-1 rounded-lg bg-accent/10 px-2.5 text-xs font-medium text-accent hover:bg-accent/20"
          >
            <Check size={13} /> {Math.round(tapped)}
          </button>
        )}
      </div>
    </div>
  )
}
