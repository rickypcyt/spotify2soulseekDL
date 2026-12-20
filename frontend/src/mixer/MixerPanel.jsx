import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, ChevronsLeft, ChevronsRight, ChevronUp, ListMusic, Loader2, Minus, Pause, Play, Plus, RotateCcw, Search } from 'lucide-react'
import { usePlayerState } from '../player/usePlayer'
import { MIXER_DRAG_TYPE } from '../constants'
import { TEMP_SOURCE } from '../utils/libraryView'
import { crossfadeGains } from './engine'
import { useDeck } from './useDeck'
import { DeckClock, OverviewWaveform, ZOOM_LEVELS, ZoomWaveform } from './Waveform'
import { Fader, Knob, VuMeter } from './controls'

// Paleta propia del mixer, oscura y sobria como una consola: grises casi negros,
// acento azul para el deck A y naranja para el B. El color va solo donde informa.
const DECK_ACCENT = { A: '#3DA5FF', B: '#FF8A1F' }
const PLAY_ON = '#36D46B'
const CUE_ON = '#FFD23F'
const DRAG_TYPE = MIXER_DRAG_TYPE
const MAX_ROWS = 400
const EQ_MIN = -30
const EQ_MAX = 6
const NUDGE = 0.04

const panel = 'rounded-[3px] border border-[#2A2A2F] bg-[#18181B]'

function bpmOf(track, bpmByPath) {
  if (!track || track.sourceId !== 'library') return null
  const value = Number(bpmByPath?.[track.path])
  return Number.isFinite(value) && value > 0 ? value : null
}

function sourceLabel(id) {
  if (id === 'library') return 'Biblioteca'
  if (id === TEMP_SOURCE) return 'Temporales'
  return id.charAt(0).toUpperCase() + id.slice(1)
}

const signed = (value, digits = 1) => `${value > 0 ? '+' : value < 0 ? '−' : '±'}${Math.abs(value).toFixed(digits)}`

/** Botón de transporte: cuadrado, con aro de color y relleno cuando está encendido. */
function TransportButton({ color, on, disabled, onClick, children, title, wide, onPointerDown, onPointerUp }) {
  return (
    <button
      type="button"
      onClick={onClick}
      onPointerDown={onPointerDown}
      onPointerUp={onPointerUp}
      onPointerLeave={onPointerUp}
      disabled={disabled}
      title={title}
      className={`flex h-10 ${wide ? 'w-16' : 'w-10'} select-none items-center justify-center rounded-[3px] border text-[11px] font-bold tracking-wider transition-colors disabled:cursor-not-allowed disabled:opacity-30`}
      style={{
        borderColor: on ? color : '#34343A',
        backgroundColor: on ? `${color}26` : '#222226',
        color: on ? color : disabled ? '#6B6B73' : '#D4D4D8',
        boxShadow: on ? `0 0 12px -2px ${color}80, inset 0 0 0 1px ${color}40` : 'inset 0 1px 0 rgba(255,255,255,0.04)',
      }}
    >
      {children}
    </button>
  )
}

function Deck({ id, deck, other, bpm, otherBpm, active, mirrored, autoSync }) {
  const accent = DECK_ACCENT[id]
  const [range, setRange] = useState(8)
  const [dropping, setDropping] = useState(false)
  const effectiveBpm = bpm ? bpm * (1 + deck.pitch / 100) : null
  const otherEffective = otherBpm ? otherBpm * (1 + other.pitch / 100) : null
  const canSync = Boolean(bpm && otherEffective && deck.status === 'ready')
  const synced = canSync && Math.abs(effectiveBpm - otherEffective) < 0.05
  const ready = deck.status === 'ready'

  const sync = () => {
    if (!canSync) return
    const target = (otherEffective / bpm - 1) * 100
    const neededRange = Math.abs(target) > 8 ? 16 : range
    if (neededRange !== range) setRange(neededRange)
    deck.setPitch(Math.max(-neededRange, Math.min(neededRange, Math.round(target * 100) / 100)))
  }

  // Sync automático: al terminar de cargar esta pista, si el otro deck ya tiene una con BPM,
  // se iguala el tempo. Solo el deck que acaba de cargar se ajusta al otro.
  const prevStatus = useRef(deck.status)
  useEffect(() => {
    const justLoaded = prevStatus.current === 'loading' && deck.status === 'ready'
    prevStatus.current = deck.status
    if (justLoaded && autoSync && canSync && Math.abs(otherEffective / bpm - 1) <= 0.16) sync()
  })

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

  const tempo = (
    <div className="flex shrink-0 flex-col items-center gap-1 border-[#2A2A2F] px-2 py-2" style={mirrored ? { borderRightWidth: 1 } : { borderLeftWidth: 1 }}>
      <button
        type="button"
        onClick={() => {
          const next = range === 8 ? 16 : 8
          setRange(next)
          if (Math.abs(deck.pitch) > next) deck.setPitch(Math.sign(deck.pitch) * next)
        }}
        className="rounded-[2px] bg-[#222226] px-1.5 py-0.5 font-mono text-[10px] text-white/60 hover:text-white"
        title="Rango del tempo"
      >
        ±{range}
      </button>
      <Fader
        label={`Tempo deck ${id}`}
        value={deck.pitch}
        min={-range}
        max={range}
        step={0.01}
        reset={0}
        onChange={deck.setPitch}
        length={150}
        marks={8}
        centerMark
        color={accent}
      />
      <span className="font-mono text-[10px] tabular-nums text-white/70">{signed(deck.pitch, 2)}%</span>
    </div>
  )

  return (
    <section
      className={`${panel} flex min-w-0 transition-colors ${mirrored ? 'flex-row-reverse' : ''}`}
      style={dropping ? { borderColor: accent, boxShadow: `inset 0 0 0 1px ${accent}` } : undefined}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes(DRAG_TYPE)) return
        event.preventDefault()
        event.dataTransfer.dropEffect = 'copy'
        setDropping(true)
      }}
      onDragLeave={() => setDropping(false)}
      onDrop={onDrop}
    >
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Cabecera: deck, título, BPM */}
        <div className="flex min-w-0 items-stretch border-b border-[#2A2A2F]">
          <span className="flex w-7 shrink-0 items-center justify-center text-sm font-black text-black" style={{ backgroundColor: accent }}>
            {id}
          </span>
          {deck.track?.coverUrl ? (
            <img src={deck.track.coverUrl} alt="" className="h-12 w-12 shrink-0 object-cover" />
          ) : null}
          <div className="min-w-0 flex-1 px-3 py-1.5">
            {deck.track ? (
              <>
                <div className="truncate text-[13px] font-semibold leading-tight text-white" title={deck.track.title}>{deck.track.title}</div>
                <div className="truncate text-[11px] leading-tight text-white/50">{deck.track.artist || deck.track.playlist}</div>
              </>
            ) : (
              <div className="py-1 text-[11px] uppercase tracking-[0.16em] text-white/30">Deck vacío · arrastra una pista</div>
            )}
            <div className="mt-1">
              <DeckClock deck={deck} active={active} />
            </div>
          </div>
          <div className="flex shrink-0 flex-col items-end justify-center border-l border-[#2A2A2F] bg-[#121214] px-3">
            <div className="font-mono text-2xl font-semibold leading-none tabular-nums" style={{ color: effectiveBpm ? '#FFFFFF' : '#4A4A52' }}>
              {effectiveBpm ? effectiveBpm.toFixed(2) : '---.--'}
            </div>
            <div className="mt-1 flex items-center gap-1.5 font-mono text-[10px] tabular-nums text-white/45">
              <span>BPM</span>
              {bpm && deck.pitch !== 0 ? <span className="text-white/30">({bpm.toFixed(1)})</span> : null}
            </div>
          </div>
        </div>

        {/* Onda completa */}
        <div className="border-b border-[#2A2A2F]">
          {deck.status === 'loading' ? (
            <div className="flex h-10 items-center justify-center gap-2 bg-[#0B0B0C] text-[11px] text-white/50">
              <Loader2 size={13} className="animate-spin" /> Cargando y analizando…
            </div>
          ) : deck.status === 'error' ? (
            <div className="flex h-10 items-center justify-center bg-[#0B0B0C] px-3 text-[11px] text-[#FF6B60]">{deck.error}</div>
          ) : (
            <OverviewWaveform deck={deck} active={active} />
          )}
        </div>

        {/* Transporte */}
        <div className="flex flex-1 items-center gap-2 p-2.5">
          <TransportButton
            color={CUE_ON}
            on={ready && !deck.playing}
            disabled={!ready}
            onClick={deck.pressCue}
            title="En pausa: marcar cue. Sonando: volver al cue."
            wide
          >
            CUE
          </TransportButton>
          <TransportButton
            color={PLAY_ON}
            on={deck.playing}
            disabled={!ready}
            onClick={deck.toggle}
            title={deck.playing ? 'Pausar' : 'Reproducir'}
            wide
          >
            {deck.playing ? <Pause size={17} fill="currentColor" /> : <Play size={17} fill="currentColor" />}
          </TransportButton>
          <span className="mx-1 h-6 w-px bg-[#2A2A2F]" />
          <TransportButton
            color={accent}
            on={synced}
            disabled={!canSync}
            onClick={sync}
            title={canSync ? 'Igualar el BPM con el otro deck' : 'Hace falta el BPM de las dos pistas (analízalo en la biblioteca)'}
            wide
          >
            SYNC
          </TransportButton>
          <div className="ml-auto flex gap-1">
            {[[-NUDGE, ChevronsLeft, 'Frenar (mantener pulsado)'], [NUDGE, ChevronsRight, 'Empujar (mantener pulsado)']].map(([amount, Icon, title]) => (
              <TransportButton
                key={amount}
                color={accent}
                disabled={!ready}
                title={title}
                onPointerDown={() => deck.bend(amount)}
                onPointerUp={() => deck.bend(0)}
              >
                <Icon size={16} />
              </TransportButton>
            ))}
          </div>
        </div>
      </div>
      {tempo}
    </section>
  )
}

function Channel({ id, deck, active, mirrored }) {
  const accent = DECK_ACCENT[id]
  const db = (v) => `${v > 0 ? '+' : ''}${v.toFixed(1)} dB`
  const knobs = (
    <div className="flex flex-col items-center gap-1.5">
      <Knob label="Hi" value={deck.eq.high} min={EQ_MIN} max={EQ_MAX} center={0} step={0.5} onChange={(v) => deck.setEq('high', v)} color={accent} format={db} />
      <Knob label="Mid" value={deck.eq.mid} min={EQ_MIN} max={EQ_MAX} center={0} step={0.5} onChange={(v) => deck.setEq('mid', v)} color={accent} format={db} />
      <Knob label="Low" value={deck.eq.low} min={EQ_MIN} max={EQ_MAX} center={0} step={0.5} onChange={(v) => deck.setEq('low', v)} color={accent} format={db} />
      <Knob
        label="Filter"
        value={deck.filter}
        min={-1}
        max={1}
        center={0}
        step={0.01}
        onChange={deck.setFilter}
        color="#E6E6EA"
        format={(v) => (Math.abs(v) < 0.02 ? 'off' : v < 0 ? `LP ${Math.round(-v * 100)}%` : `HP ${Math.round(v * 100)}%`)}
      />
    </div>
  )
  const fader = (
    <div className={`flex items-end gap-1.5 ${mirrored ? 'flex-row-reverse' : ''}`}>
      <Fader label={`Volumen deck ${id}`} value={deck.volume} min={0} max={1} step={0.01} reset={1} onChange={deck.setVolume} length={140} color={accent} />
      <VuMeter getLevel={deck.getLevel} active={active} height={140} />
    </div>
  )
  return (
    <div className="flex flex-col items-center gap-3">
      <span className="flex h-5 w-full items-center justify-center rounded-[2px] text-[11px] font-black text-black" style={{ backgroundColor: accent }}>{id}</span>
      {knobs}
      {fader}
    </div>
  )
}

function MixerStrip({ deckA, deckB, crossfader, onCrossfader, active }) {
  return (
    <section className={`${panel} flex flex-col items-center gap-3 px-3 py-2.5`}>
      <div className="flex gap-5">
        <Channel id="A" deck={deckA} active={active} />
        <span className="w-px self-stretch bg-[#2A2A2F]" />
        <Channel id="B" deck={deckB} active={active} mirrored />
      </div>
      <div className="flex w-full items-center gap-2 border-t border-[#2A2A2F] pt-2">
        <span className="text-[10px] font-black" style={{ color: DECK_ACCENT.A }}>A</span>
        <Fader
          label="Crossfader"
          orientation="horizontal"
          value={crossfader}
          min={-1}
          max={1}
          step={0.01}
          reset={0}
          onChange={onCrossfader}
          length={150}
          marks={8}
          centerMark
        />
        <span className="text-[10px] font-black" style={{ color: DECK_ACCENT.B }}>B</span>
      </div>
    </section>
  )
}

const COLUMNS = [
  { key: 'index', label: '#', className: 'w-12 text-right pr-3', sortable: true },
  { key: 'title', label: 'Título', className: 'min-w-0 flex-[3]', sortable: true },
  { key: 'artist', label: 'Artista', className: 'min-w-0 flex-[2]', sortable: true },
  { key: 'playlist', label: 'Playlist', className: 'min-w-0 flex-[2] hidden xl:block', sortable: true },
  { key: 'bpm', label: 'BPM', className: 'w-16 text-right', sortable: true },
  { key: 'decks', label: 'Cargar', className: 'w-[4.5rem] text-center', sortable: false },
]

function TrackBrowser({ deckA, deckB, bpmByPath }) {
  const { sources } = usePlayerState()
  const [query, setQuery] = useState('')
  const [selectedList, setSelectedList] = useState('') // '' = todas; si no, `${sourceId}|${nombre}`
  const [sort, setSort] = useState({ key: 'index', dir: 1 })
  const [cursor, setCursor] = useState(0)
  const listRef = useRef(null)

  const { tracks, tree } = useMemo(() => {
    const seen = new Set()
    const list = []
    const groups = []
    Object.entries(sources || {}).forEach(([sourceId, playlists]) => {
      const group = { sourceId, label: sourceLabel(sourceId), playlists: [] }
      ;(playlists || []).forEach((entry) => {
        const listKey = `${sourceId}|${entry.name}`
        group.playlists.push({ key: listKey, name: entry.name, count: entry.items.length })
        entry.items.forEach((item) => {
          const key = `${sourceId}|${item.path}`
          if (seen.has(key)) return
          seen.add(key)
          list.push({
            ...item, key, sourceId, playlist: entry.name, listKey, index: list.length + 1,
            search: `${item.title} ${item.artist} ${entry.name}`.toLowerCase(),
          })
        })
      })
      if (group.playlists.length) groups.push(group)
    })
    return { tracks: list, tree: groups }
  }, [sources])

  const rows = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean)
    const out = tracks
      .filter((track) => (!selectedList || track.listKey === selectedList) && words.every((word) => track.search.includes(word)))
      .map((track) => ({ ...track, bpm: bpmOf(track, bpmByPath) }))
    const { key, dir } = sort
    if (key !== 'index' || dir !== 1) {
      out.sort((a, b) => {
        const va = a[key]
        const vb = b[key]
        if (va == null && vb == null) return 0
        if (va == null) return 1
        if (vb == null) return -1
        return (typeof va === 'number' ? va - vb : String(va).localeCompare(String(vb), undefined, { sensitivity: 'base' })) * dir
      })
    }
    return out
  }, [tracks, query, selectedList, sort, bpmByPath])

  useEffect(() => { setCursor(0) }, [query, selectedList, sort])

  const visible = rows.slice(0, MAX_ROWS)
  const selected = visible[Math.min(cursor, visible.length - 1)]

  useEffect(() => {
    listRef.current?.querySelector('[data-cursor="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [cursor])

  const loadable = (track) => {
    const { search: _search, listKey: _listKey, index: _index, bpm: _bpm, ...rest } = track
    return rest
  }
  // Deck libre; si los dos tienen pista, el que no suena (para no cortar lo que escuchas).
  const autoDeck = () => {
    if (!deckA.track) return deckA
    if (!deckB.track) return deckB
    if (deckA.playing && !deckB.playing) return deckB
    if (deckB.playing && !deckA.playing) return deckA
    return lastLoaded.current === 'A' ? deckB : deckA
  }
  const lastLoaded = useRef('B')
  useEffect(() => { if (deckA.track) lastLoaded.current = 'A' }, [deckA.track])
  useEffect(() => { if (deckB.track) lastLoaded.current = 'B' }, [deckB.track])

  const onKeyDown = (event) => {
    if (!visible.length) return
    if (event.key === 'ArrowDown') setCursor((c) => Math.min(visible.length - 1, c + 1))
    else if (event.key === 'ArrowUp') setCursor((c) => Math.max(0, c - 1))
    else if (event.key === 'PageDown') setCursor((c) => Math.min(visible.length - 1, c + 12))
    else if (event.key === 'PageUp') setCursor((c) => Math.max(0, c - 12))
    else if (event.key === 'ArrowLeft' && selected) deckA.load(loadable(selected))
    else if (event.key === 'ArrowRight' && selected) deckB.load(loadable(selected))
    else if (event.key === 'Enter' && selected) autoDeck().load(loadable(selected))
    else return
    event.preventDefault()
  }

  const toggleSort = (key) => setSort((prev) => (prev.key === key ? { key, dir: -prev.dir } : { key, dir: 1 }))

  const listButton = (key, label, count, depth = 0) => {
    const on = selectedList === key
    return (
      <button
        key={key || 'all'}
        type="button"
        onClick={() => setSelectedList(key)}
        className={`flex w-full items-center gap-2 py-1.5 pr-2 text-left text-[12px] transition-colors ${on ? 'bg-[#2B4A6B] text-white' : 'text-white/70 hover:bg-white/5 hover:text-white'}`}
        style={{ paddingLeft: 10 + depth * 12 }}
      >
        <ListMusic size={13} className={on ? 'text-[#8CC8FF]' : 'text-white/30'} />
        <span className="min-w-0 flex-1 truncate">{label}</span>
        <span className="shrink-0 font-mono text-[10px] tabular-nums text-white/35">{count}</span>
      </button>
    )
  }

  return (
    <section className={`${panel} flex h-[26rem] min-h-0 overflow-hidden`}>
      {/* Árbol de playlists */}
      <aside className="flex w-56 shrink-0 flex-col border-r border-[#2A2A2F] bg-[#141416]">
        <div className="border-b border-[#2A2A2F] px-2.5 py-2 text-[10px] font-semibold uppercase tracking-[0.16em] text-white/40">
          Explorador
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto py-1">
          {listButton('', 'Todas las pistas', tracks.length)}
          {tree.map((group) => (
            <div key={group.sourceId} className="mt-2">
              <div className="px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-white/35">{group.label}</div>
              {group.playlists.map((entry) => listButton(entry.key, entry.name, entry.count, 1))}
            </div>
          ))}
        </div>
      </aside>

      {/* Lista de pistas */}
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center gap-2 border-b border-[#2A2A2F] bg-[#141416] px-2.5 py-2">
          <div className="relative min-w-0 flex-1">
            <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-white/35" />
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'ArrowDown') {
                  event.preventDefault()
                  listRef.current?.focus()
                }
              }}
              placeholder="Buscar título, artista o playlist"
              className="w-full rounded-[2px] border border-[#2E2E33] bg-[#0E0E10] py-1.5 pl-8 pr-3 text-[12px] text-white placeholder:text-white/30 focus:border-[#3DA5FF] focus:outline-none"
            />
          </div>
          <span className="shrink-0 font-mono text-[10px] tabular-nums text-white/40">{rows.length} pistas</span>
        </div>

        {/* Cabecera de columnas */}
        <div className="flex items-center gap-2 border-b border-[#2A2A2F] bg-[#1E1E22] px-2 py-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-white/45">
          <span className="w-7 shrink-0" />
          {COLUMNS.map((col) => (
            <button
              key={col.key}
              type="button"
              disabled={!col.sortable}
              onClick={() => col.sortable && toggleSort(col.key)}
              className={`${col.className} flex items-center gap-1 truncate text-left uppercase disabled:cursor-default ${col.key === 'bpm' || col.key === 'index' ? 'justify-end' : col.key === 'decks' ? 'justify-center' : ''} ${sort.key === col.key ? 'text-white' : 'hover:text-white/80'}`}
            >
              {col.label}
              {sort.key === col.key && (sort.dir === 1 ? <ChevronUp size={11} /> : <ChevronDown size={11} />)}
            </button>
          ))}
        </div>

        {tracks.length === 0 ? (
          <p className="p-6 text-center text-[12px] text-white/40">La biblioteca está vacía o aún se está cargando.</p>
        ) : (
          <ul
            ref={listRef}
            tabIndex={0}
            onKeyDown={onKeyDown}
            className="min-h-0 flex-1 overflow-y-auto outline-none"
          >
            {visible.map((track, i) => {
              const loadedA = deckA.track?.key === track.key
              const loadedB = deckB.track?.key === track.key
              const isCursor = i === cursor
              return (
                <li
                  key={track.key}
                  data-cursor={isCursor}
                  draggable
                  onDragStart={(event) => {
                    event.dataTransfer.setData(DRAG_TYPE, JSON.stringify(loadable(track)))
                    event.dataTransfer.effectAllowed = 'copy'
                  }}
                  onClick={() => setCursor(i)}
                  onDoubleClick={() => autoDeck().load(loadable(track))}
                  className={`flex h-8 cursor-default items-center gap-2 px-2 text-[12px] ${isCursor ? 'bg-[#2B4A6B]' : i % 2 ? 'bg-[#1B1B1F]' : 'bg-[#18181B]'} ${isCursor ? '' : 'hover:bg-[#24242A]'}`}
                >
                  {track.coverUrl ? (
                    <img src={track.coverUrl} alt="" loading="lazy" className="h-6 w-6 shrink-0 rounded-[2px] object-cover" />
                  ) : (
                    <span className="h-6 w-6 shrink-0 rounded-[2px] bg-[#0E0E10]" />
                  )}
                  <span className="w-12 shrink-0 pr-3 text-right font-mono text-[10px] tabular-nums text-white/30">{track.index}</span>
                  <span className={`min-w-0 flex-[3] truncate ${loadedA || loadedB ? 'font-semibold' : ''}`} style={{ color: loadedA ? DECK_ACCENT.A : loadedB ? DECK_ACCENT.B : '#EDEDF0' }}>
                    {track.title}
                  </span>
                  <span className="min-w-0 flex-[2] truncate text-white/55">{track.artist}</span>
                  <span className="hidden min-w-0 flex-[2] truncate text-white/35 xl:block">{track.playlist}</span>
                  <span className="w-16 shrink-0 text-right font-mono tabular-nums text-white/70">{track.bpm ? track.bpm.toFixed(1) : ''}</span>
                  <span className="flex w-[4.5rem] shrink-0 justify-center gap-1">
                    {[['A', deckA, loadedA], ['B', deckB, loadedB]].map(([deckId, deck, loaded]) => (
                      <button
                        key={deckId}
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation()
                          deck.load(loadable(track))
                        }}
                        className="h-5 w-6 rounded-[2px] border text-[10px] font-black transition-colors"
                        style={loaded
                          ? { borderColor: DECK_ACCENT[deckId], backgroundColor: DECK_ACCENT[deckId], color: '#000' }
                          : { borderColor: '#3A3A40', color: DECK_ACCENT[deckId], backgroundColor: 'transparent' }}
                        title={`Cargar en el deck ${deckId}`}
                      >
                        {deckId}
                      </button>
                    ))}
                  </span>
                </li>
              )
            })}
            {rows.length > MAX_ROWS && (
              <li className="px-3 py-3 text-center text-[11px] text-white/35">
                y {rows.length - MAX_ROWS} más: afina la búsqueda o elige una playlist
              </li>
            )}
            {rows.length === 0 && (
              <li className="px-3 py-6 text-center text-[12px] text-white/35">Nada coincide con la búsqueda.</li>
            )}
          </ul>
        )}
        <div className="border-t border-[#2A2A2F] bg-[#141416] px-2.5 py-1 text-[10px] text-white/30">
          ↑ ↓ moverse · ← cargar en A · → cargar en B · Enter / doble clic: deck libre o el que no suena · Espacio: play/pausa los dos
        </div>
      </div>
    </section>
  )
}

/** Sección Mixer: dos decks con ondas espectrales, EQ, filtro, volumen, vúmetros y crossfader. */
export default function MixerPanel({ active, bpmByPath }) {
  const deckA = useDeck()
  const deckB = useDeck()
  const [crossfader, setCrossfader] = useState(0)
  const [zoomIndex, setZoomIndex] = useState(2)
  const zoom = ZOOM_LEVELS[zoomIndex]
  const changeZoom = useCallback((delta) => {
    setZoomIndex((i) => Math.min(ZOOM_LEVELS.length - 1, Math.max(0, i + delta)))
  }, [])

  const { setXfade: setXfadeA } = deckA
  const { setXfade: setXfadeB } = deckB
  useEffect(() => {
    const [gainA, gainB] = crossfadeGains(crossfader)
    setXfadeA(gainA)
    setXfadeB(gainB)
  }, [crossfader, setXfadeA, setXfadeB])

  const bpmA = bpmOf(deckA.track, bpmByPath)
  const bpmB = bpmOf(deckB.track, bpmByPath)
  const [autoSync, setAutoSync] = useState(true)

  const bothReady = deckA.status === 'ready' && deckB.status === 'ready'
  const anyPlaying = deckA.playing || deckB.playing
  // Play/pausa de los dos a la vez (lo que hace falta para oír cómo quedan juntas).
  const toggleBoth = useCallback(() => {
    if (anyPlaying) {
      deckA.pause()
      deckB.pause()
    } else {
      deckA.play()
      deckB.play()
    }
  }, [anyPlaying, deckA, deckB])
  // Vuelve los dos al cue y arranca a la vez.
  const restartBoth = useCallback(() => {
    deckA.seek(deckA.cue)
    deckB.seek(deckB.cue)
    deckA.play()
    deckB.play()
  }, [deckA, deckB])

  useEffect(() => {
    if (!active) return undefined
    const onKey = (event) => {
      const tag = event.target?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || event.target?.isContentEditable) return
      if (event.ctrlKey || event.metaKey || event.altKey) return
      if (event.code === 'Space') toggleBoth()
      else if (event.key === 'r' || event.key === 'R') restartBoth()
      else return
      event.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [active, toggleBoth, restartBoth])

  return (
    <div className="flex flex-col gap-2 rounded-[4px] border border-[#232327] bg-[#0F0F11] p-2 text-white">
      <section className="relative overflow-hidden rounded-[3px] border border-[#2A2A2F] bg-[#0B0B0C]">
        <ZoomWaveform deck={deckA} active={active} bpm={bpmA} zoom={zoom} onZoom={changeZoom} accent={DECK_ACCENT.A} label="A" empty={deckA.track ? '' : 'Deck A vacío'} />
        <div className="h-px bg-[#2A2A2F]" />
        <ZoomWaveform deck={deckB} active={active} bpm={bpmB} zoom={zoom} onZoom={changeZoom} accent={DECK_ACCENT.B} label="B" empty={deckB.track ? '' : 'Deck B vacío'} />
        <div className="absolute right-1.5 top-1.5 z-20 flex items-center gap-px rounded-[2px] bg-black/70 text-white/70 ring-1 ring-white/10">
          <button type="button" onClick={() => changeZoom(-1)} className="px-1.5 py-1 hover:text-white" title="Acercar">
            <Plus size={12} />
          </button>
          <span className="w-8 text-center font-mono text-[10px] tabular-nums">{zoom}s</span>
          <button type="button" onClick={() => changeZoom(1)} className="px-1.5 py-1 hover:text-white" title="Alejar">
            <Minus size={12} />
          </button>
        </div>
      </section>

      {/* Controles de los dos decks a la vez */}
      <section className={`${panel} flex flex-wrap items-center gap-2 px-2.5 py-2`}>
        <TransportButton
          color={PLAY_ON}
          on={anyPlaying}
          disabled={deckA.status !== 'ready' && deckB.status !== 'ready'}
          onClick={toggleBoth}
          title="Reproducir / pausar los dos decks a la vez (Espacio)"
          wide
        >
          {anyPlaying ? <Pause size={17} fill="currentColor" /> : <Play size={17} fill="currentColor" />}
        </TransportButton>
        <TransportButton
          color={CUE_ON}
          disabled={!bothReady}
          onClick={restartBoth}
          title="Volver los dos al cue y arrancar juntos (R)"
        >
          <RotateCcw size={16} />
        </TransportButton>
        <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-white/50">A + B juntos</span>
        <span className="mx-1 h-6 w-px bg-[#2A2A2F]" />
        <button
          type="button"
          onClick={() => setAutoSync((v) => !v)}
          className="flex items-center gap-1.5 rounded-[3px] border px-2 py-1 text-[11px] font-semibold transition-colors"
          style={autoSync
            ? { borderColor: '#3DA5FF', color: '#8CC8FF', backgroundColor: '#3DA5FF1F' }
            : { borderColor: '#34343A', color: '#8A8A92', backgroundColor: '#222226' }}
          title="Al cargar una pista, igualar su BPM con el otro deck"
        >
          <span className="h-2 w-2 rounded-full" style={{ backgroundColor: autoSync ? '#3DA5FF' : '#4A4A52' }} />
          Sync automático
        </button>
        <button
          type="button"
          onClick={() => setCrossfader(0)}
          className="rounded-[3px] border border-[#34343A] bg-[#222226] px-2 py-1 text-[11px] font-semibold text-white/70 hover:text-white"
          title="Crossfader al centro: los dos suenan igual"
        >
          Crossfader al centro
        </button>
        <span className="ml-auto hidden text-[10px] text-white/30 md:inline">Espacio: play/pausa ambos · R: reiniciar ambos</span>
      </section>

      <div className="grid grid-cols-1 gap-2 lg:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
        <Deck id="A" deck={deckA} other={deckB} bpm={bpmA} otherBpm={bpmB} active={active} autoSync={autoSync} />
        <MixerStrip deckA={deckA} deckB={deckB} crossfader={crossfader} onCrossfader={setCrossfader} active={active} />
        <Deck id="B" deck={deckB} other={deckA} bpm={bpmB} otherBpm={bpmA} active={active} mirrored autoSync={autoSync} />
      </div>

      <TrackBrowser deckA={deckA} deckB={deckB} bpmByPath={bpmByPath} />
    </div>
  )
}
