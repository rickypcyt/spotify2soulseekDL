import { useEffect, useMemo, useState } from 'react'
import { Loader2, Pause, Play, Search } from 'lucide-react'
import { usePlayerState } from '../player/usePlayer'
import { crossfadeGains } from './engine'
import { useDeck } from './useDeck'
import { DeckClock, OverviewWaveform, ZoomWaveform } from './Waveform'

const DECK_COLORS = {
  A: { wave: '#7DD3FC', low: '#2563EB' },
  B: { wave: '#FCD34D', low: '#EA580C' },
}
const DRAG_TYPE = 'application/x-mixer-track'
const MAX_ROWS = 200
const EQ_MIN = -30
const EQ_MAX = 6

function bpmOf(track, bpmByPath) {
  if (!track || track.sourceId !== 'library') return null
  const value = Number(bpmByPath?.[track.path])
  return Number.isFinite(value) && value > 0 ? value : null
}

function Deck({ id, deck, other, bpm, otherBpm, active }) {
  const colors = DECK_COLORS[id]
  const [range, setRange] = useState(8)
  const [dropping, setDropping] = useState(false)
  const effectiveBpm = bpm ? bpm * (1 + deck.pitch / 100) : null
  const otherEffective = otherBpm ? otherBpm * (1 + other.pitch / 100) : null
  const canSync = Boolean(bpm && otherEffective && deck.status === 'ready')

  const sync = () => {
    if (!canSync) return
    const target = (otherEffective / bpm - 1) * 100
    const neededRange = Math.abs(target) > 8 ? 16 : range
    if (neededRange !== range) setRange(neededRange)
    deck.setPitch(Math.max(-neededRange, Math.min(neededRange, Math.round(target * 100) / 100)))
  }

  const onDrop = (event) => {
    setDropping(false)
    const raw = event.dataTransfer.getData(DRAG_TYPE)
    if (!raw) return
    event.preventDefault()
    try {
      deck.load(JSON.parse(raw))
    } catch {
      // arrastre de otra cosa
    }
  }

  return (
    <section
      className={`flex min-w-0 flex-col gap-3 rounded-lg border bg-surface p-3 transition-colors ${dropping ? 'border-accent' : 'border-line'}`}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes(DRAG_TYPE)) return
        event.preventDefault()
        event.dataTransfer.dropEffect = 'copy'
        setDropping(true)
      }}
      onDragLeave={() => setDropping(false)}
      onDrop={onDrop}
    >
      <div className="flex min-w-0 items-center gap-3">
        <span
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded text-sm font-bold text-sunken"
          style={{ backgroundColor: colors.wave }}
        >
          {id}
        </span>
        {deck.track?.coverUrl ? (
          <img src={deck.track.coverUrl} alt="" className="h-9 w-9 shrink-0 rounded object-cover" />
        ) : null}
        <div className="min-w-0 flex-1">
          {deck.track ? (
            <>
              <div className="truncate text-sm font-medium text-fg" title={deck.track.title}>{deck.track.title}</div>
              <div className="truncate text-xs text-muted">{deck.track.artist || deck.track.playlist}</div>
            </>
          ) : (
            <div className="text-sm text-dim">Arrastra una canción aquí o usa el botón {id} de la lista</div>
          )}
        </div>
        <div className="shrink-0 text-right">
          <div className="font-mono text-base tabular-nums text-fg">{effectiveBpm ? effectiveBpm.toFixed(1) : '—'}</div>
          <div className="text-[10px] uppercase tracking-wider text-dim">BPM</div>
        </div>
      </div>

      {deck.status === 'loading' && (
        <div className="flex h-12 items-center justify-center gap-2 rounded bg-sunken text-xs text-muted">
          <Loader2 size={14} className="animate-spin" /> Cargando y analizando la onda…
        </div>
      )}
      {deck.status === 'error' && (
        <div className="flex h-12 items-center justify-center rounded bg-sunken px-3 text-xs text-red-400">{deck.error}</div>
      )}
      {(deck.status === 'ready' || deck.status === 'empty') && (
        <OverviewWaveform deck={deck} colors={colors} active={active} />
      )}

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={deck.pressCue}
          disabled={deck.status !== 'ready'}
          className="btn-secondary !min-h-0 !px-3 !py-2 font-semibold"
          title="En pausa: marcar cue. Sonando: volver al cue."
        >
          CUE
        </button>
        <button
          type="button"
          onClick={deck.toggle}
          disabled={deck.status !== 'ready'}
          className="btn-primary !min-h-0 !px-3 !py-2"
          aria-label={deck.playing ? 'Pausar' : 'Reproducir'}
        >
          {deck.playing ? <Pause size={16} /> : <Play size={16} />}
        </button>
        <button
          type="button"
          onClick={sync}
          disabled={!canSync}
          className="btn-secondary !min-h-0 !px-3 !py-2 font-semibold"
          title={canSync ? 'Igualar el BPM con el otro deck' : 'Hace falta el BPM de las dos pistas (analízalo en la biblioteca)'}
        >
          SYNC
        </button>
        <div className="ml-auto">
          <DeckClock deck={deck} active={active} />
        </div>
      </div>

      <div className="flex items-center gap-2 text-xs text-muted">
        <span className="w-10 shrink-0">Pitch</span>
        <input
          type="range"
          min={-range}
          max={range}
          step={0.05}
          value={deck.pitch}
          onChange={(event) => deck.setPitch(Number(event.target.value))}
          onDoubleClick={() => deck.setPitch(0)}
          className="min-w-0 flex-1"
          style={{ accentColor: colors.wave }}
          title="Doble clic: volver a 0"
        />
        <span className="w-14 shrink-0 text-right font-mono tabular-nums text-fg">
          {deck.pitch > 0 ? '+' : ''}{deck.pitch.toFixed(2)}%
        </span>
        <button
          type="button"
          onClick={() => {
            const next = range === 8 ? 16 : 8
            setRange(next)
            if (Math.abs(deck.pitch) > next) deck.setPitch(Math.sign(deck.pitch) * next)
          }}
          className="btn-ghost !min-h-0 !px-2 !py-1 text-xs"
          title="Rango del pitch"
        >
          ±{range}
        </button>
      </div>
    </section>
  )
}

function Knob({ label, value, onChange, color }) {
  return (
    <label className="flex items-center gap-2 text-[10px] uppercase tracking-wider text-dim">
      <span className="w-3">{label}</span>
      <input
        type="range"
        min={EQ_MIN}
        max={EQ_MAX}
        step={0.5}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
        onDoubleClick={() => onChange(0)}
        className="w-20"
        style={{ accentColor: color }}
        title={`${value > 0 ? '+' : ''}${value} dB · doble clic: 0`}
      />
    </label>
  )
}

function Channel({ id, deck }) {
  const color = DECK_COLORS[id].wave
  return (
    <div className="flex flex-col items-center gap-2">
      <Knob label="H" value={deck.eq.high} onChange={(db) => deck.setEq('high', db)} color={color} />
      <Knob label="M" value={deck.eq.mid} onChange={(db) => deck.setEq('mid', db)} color={color} />
      <Knob label="L" value={deck.eq.low} onChange={(db) => deck.setEq('low', db)} color={color} />
      <input
        type="range"
        min={0}
        max={1}
        step={0.01}
        value={deck.volume}
        onChange={(event) => deck.setVolume(Number(event.target.value))}
        className="h-28"
        style={{ writingMode: 'vertical-lr', direction: 'rtl', accentColor: color }}
        aria-label={`Volumen deck ${id}`}
      />
      <span className="text-xs font-semibold" style={{ color }}>{id}</span>
    </div>
  )
}

function MixerStrip({ deckA, deckB, crossfader, onCrossfader }) {
  return (
    <section className="flex flex-col items-center justify-between gap-3 rounded-lg border border-line bg-surface p-3">
      <div className="flex gap-4">
        <Channel id="A" deck={deckA} />
        <Channel id="B" deck={deckB} />
      </div>
      <input
        type="range"
        min={-1}
        max={1}
        step={0.01}
        value={crossfader}
        onChange={(event) => onCrossfader(Number(event.target.value))}
        onDoubleClick={() => onCrossfader(0)}
        className="w-full"
        aria-label="Crossfader"
        title="Crossfader · doble clic: centro"
      />
    </section>
  )
}

function TrackBrowser({ deckA, deckB, bpmByPath }) {
  const { sources } = usePlayerState()
  const [query, setQuery] = useState('')
  const [playlist, setPlaylist] = useState('')

  const tracks = useMemo(() => {
    const seen = new Set()
    const list = []
    Object.entries(sources || {}).forEach(([sourceId, playlists]) => {
      ;(playlists || []).forEach((entry) => {
        entry.items.forEach((item) => {
          const key = `${sourceId}|${item.path}`
          if (seen.has(key)) return
          seen.add(key)
          list.push({ ...item, key, sourceId, playlist: entry.name, search: `${item.title} ${item.artist} ${entry.name}`.toLowerCase() })
        })
      })
    })
    return list
  }, [sources])

  const playlistNames = useMemo(() => [...new Set(tracks.map((track) => track.playlist))].sort((a, b) => a.localeCompare(b)), [tracks])

  const filtered = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean)
    return tracks.filter((track) => (!playlist || track.playlist === playlist) && words.every((word) => track.search.includes(word)))
  }, [tracks, query, playlist])

  const loadable = (track) => {
    const { search: _search, ...rest } = track
    return rest
  }

  return (
    <section className="flex min-h-0 flex-col rounded-lg border border-line bg-surface">
      <div className="flex flex-wrap items-center gap-2 border-b border-line p-3">
        <div className="relative min-w-[12rem] flex-1">
          <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-dim" />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Buscar canción, artista o playlist"
            className="w-full rounded border border-line bg-sunken py-2 pl-8 pr-3 text-sm text-fg placeholder:text-dim focus:border-accent-2 focus:outline-none"
          />
        </div>
        <select
          value={playlist}
          onChange={(event) => setPlaylist(event.target.value)}
          className="rounded border border-line bg-sunken px-2 py-2 text-sm text-fg"
        >
          <option value="">Todas las playlists</option>
          {playlistNames.map((name) => <option key={name} value={name}>{name}</option>)}
        </select>
        <span className="text-xs text-dim">{filtered.length} canciones</span>
      </div>
      {tracks.length === 0 ? (
        <p className="p-6 text-center text-sm text-dim">La biblioteca está vacía o aún se está cargando.</p>
      ) : (
        <ul className="divide-y divide-line">
          {filtered.slice(0, MAX_ROWS).map((track) => {
            const bpm = bpmOf(track, bpmByPath)
            const loadedA = deckA.track?.key === track.key
            const loadedB = deckB.track?.key === track.key
            return (
              <li
                key={track.key}
                draggable
                onDragStart={(event) => {
                  event.dataTransfer.setData(DRAG_TYPE, JSON.stringify(loadable(track)))
                  event.dataTransfer.effectAllowed = 'copy'
                }}
                onDoubleClick={() => (deckA.track && !deckB.track ? deckB : deckA).load(loadable(track))}
                className="flex cursor-grab items-center gap-3 px-3 py-2 hover:bg-surface-2"
              >
                {track.coverUrl ? (
                  <img src={track.coverUrl} alt="" loading="lazy" className="h-8 w-8 shrink-0 rounded object-cover" />
                ) : (
                  <span className="h-8 w-8 shrink-0 rounded bg-sunken" />
                )}
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm text-fg">{track.title}</div>
                  <div className="truncate text-xs text-muted">{[track.artist, track.playlist].filter(Boolean).join(' · ')}</div>
                </div>
                <span className="w-12 shrink-0 text-right font-mono text-xs tabular-nums text-muted">{bpm ? bpm.toFixed(0) : ''}</span>
                {[['A', deckA, loadedA], ['B', deckB, loadedB]].map(([id, deck, loaded]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => deck.load(loadable(track))}
                    className="btn-secondary !min-h-0 !px-2.5 !py-1 text-xs font-semibold"
                    style={loaded ? { borderColor: DECK_COLORS[id].wave, color: DECK_COLORS[id].wave } : undefined}
                    title={`Cargar en el deck ${id}`}
                  >
                    {id}
                  </button>
                ))}
              </li>
            )
          })}
          {filtered.length > MAX_ROWS && (
            <li className="px-3 py-3 text-center text-xs text-dim">
              y {filtered.length - MAX_ROWS} más: afina la búsqueda
            </li>
          )}
        </ul>
      )}
    </section>
  )
}

/** Sección Mixer: dos decks con sus ondas, EQ, volumen y crossfader. */
export default function MixerPanel({ active, bpmByPath }) {
  const deckA = useDeck()
  const deckB = useDeck()
  const [crossfader, setCrossfader] = useState(0)

  const { setXfade: setXfadeA } = deckA
  const { setXfade: setXfadeB } = deckB
  useEffect(() => {
    const [gainA, gainB] = crossfadeGains(crossfader)
    setXfadeA(gainA)
    setXfadeB(gainB)
  }, [crossfader, setXfadeA, setXfadeB])

  const bpmA = bpmOf(deckA.track, bpmByPath)
  const bpmB = bpmOf(deckB.track, bpmByPath)

  return (
    <div className="flex flex-col gap-4">
      <section className="overflow-hidden rounded-lg border border-line bg-sunken">
        <ZoomWaveform deck={deckA} colors={DECK_COLORS.A} active={active} label="A" />
        <div className="h-px bg-line" />
        <ZoomWaveform deck={deckB} colors={DECK_COLORS.B} active={active} label="B" />
      </section>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
        <Deck id="A" deck={deckA} other={deckB} bpm={bpmA} otherBpm={bpmB} active={active} />
        <MixerStrip deckA={deckA} deckB={deckB} crossfader={crossfader} onCrossfader={setCrossfader} />
        <Deck id="B" deck={deckB} other={deckA} bpm={bpmB} otherBpm={bpmA} active={active} />
      </div>

      <TrackBrowser deckA={deckA} deckB={deckB} bpmByPath={bpmByPath} />
    </div>
  )
}
