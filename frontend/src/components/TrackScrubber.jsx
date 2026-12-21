import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowDown, ArrowUp } from 'lucide-react'

// Menos pistas que esto no necesitan navegador: la lista entra en pocas pantallas.
const MIN_TRACKS = 8

/** Alto de la barra superior fija: al saltar a una pista, que no quede tapada. */
function topBarHeight() {
  return document.querySelector('[data-top-bar]')?.getBoundingClientRect().height || 0
}

/**
 * Riel en su propia columna a la derecha de las tarjetas, fijo y a toda la altura (al estilo del minimapa de Grok): una marca por fila
 * de pistas visible, la actual resaltada. Pasar el mouse muestra el nombre; clic o arrastre
 * salta a esa pista. Arriba y abajo, botones para ir al principio y al final.
 *
 * Lee las tarjetas del DOM (``[data-track-index]`` visibles dentro de ``containerRef``)
 * para respetar el orden real. Solo las pendientes (``[data-pending]``); una pista cuya
 * descarga acaba de completarse en vivo (``[data-just-downloaded]``) queda en verde parpadeando;
 * una cuya búsqueda terminó sin resultados (``[data-no-results]``), en rojo; una con
 * resultados (``[data-searched]``), en blanco: parpadeando hasta que pasas por ella.
 * Sin buscar todavía (o buscando), gris.
 */
export default function TrackScrubber({ containerRef, tracks }) {
  const [items, setItems] = useState([]) // filas: [{ indices, element }]
  const [current, setCurrent] = useState(-1) // posición en items
  const [hover, setHover] = useState(null) // { position, y }
  const railRef = useRef(null)
  const draggingRef = useRef(false)
  const [topOffset, setTopOffset] = useState(0) // alto de la barra superior fija

  // La columna se pega bajo la barra superior: seguir su alto (cambia con las pestañas).
  useEffect(() => {
    const bar = document.querySelector('[data-top-bar]')
    if (!bar) return undefined
    const update = () => setTopOffset(bar.getBoundingClientRect().height)
    update()
    const observer = new ResizeObserver(update)
    observer.observe(bar)
    return () => observer.disconnect()
  }, [])

  // Una marca por fila: en el grid de dos columnas, las tarjetas que comparten fila
  // (mismo contenedor y misma altura) van juntas, así cada paso mueve la vista.
  const collect = useCallback(() => {
    const root = containerRef.current
    if (!root) return
    const elements = [...root.querySelectorAll('[data-track-index][data-pending]')].filter((el) => el.offsetParent !== null)
    const rows = []
    let last = null
    elements.forEach((element) => {
      const top = element.offsetTop
      const downloaded = element.dataset.justDownloaded === 'true'
      const noResults = element.dataset.noResults === 'true'
      const searched = element.dataset.searched ? [element.dataset.searched] : []
      if (last && last.parent === element.parentElement && Math.abs(last.top - top) < 4) {
        last.indices.push(Number(element.dataset.trackIndex))
        last.downloaded = last.downloaded || downloaded
        last.noResults = last.noResults || noResults
        last.searched = [...last.searched, ...searched]
      } else {
        last = { parent: element.parentElement, top, element, downloaded, noResults, searched, indices: [Number(element.dataset.trackIndex)] }
        rows.push(last)
      }
    })
    // Una fila se marca si alguna de sus pistas acaba de descargarse.
    const key = (row) => `${row.indices.join(',')}|${row.downloaded ? 1 : 0}|${row.noResults ? 1 : 0}|${row.searched.join(',')}`
    setItems((previous) => (
      previous.length === rows.length && previous.every((item, i) => item.element === rows[i].element && key(item) === key(rows[i]))
        ? previous
        : rows.map(({ element, indices, downloaded, noResults, searched }) => ({ element, indices, downloaded, noResults, searched }))
    ))
  }, [containerRef])

  // Recolectar al cambiar las pistas, al pasar una a «Descargadas» y al abrir/cerrar
  // sus secciones. Agrupado por frame: las tarjetas cambian seguido (progreso, previews).
  useEffect(() => {
    const root = containerRef.current
    if (!root) return undefined
    let frame = 0
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(() => { frame = 0; collect() })
    }
    collect()
    root.addEventListener('toggle', schedule, true)
    const observer = new MutationObserver(schedule)
    observer.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'data-pending', 'data-just-downloaded', 'data-no-results', 'data-searched'] })
    // También al mostrarse la pestaña (pasa de oculta a visible: cambia de tamaño).
    const resize = new ResizeObserver(schedule)
    resize.observe(root)
    return () => {
      root.removeEventListener('toggle', schedule, true)
      observer.disconnect()
      resize.disconnect()
      if (frame) cancelAnimationFrame(frame)
    }
  }, [collect, containerRef, tracks])

  // Pista actual: la que cruza una línea a un tercio de la pantalla.
  useEffect(() => {
    if (items.length === 0) return undefined
    let frame = 0
    const update = () => {
      frame = 0
      const line = topBarHeight() + (window.innerHeight - topBarHeight()) / 3
      let found = -1
      for (let i = 0; i < items.length; i += 1) {
        const rect = items[i].element.getBoundingClientRect()
        if (rect.height === 0) continue
        if (rect.top <= line) found = i
        else break
      }
      setCurrent(found)
    }
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update)
    }
    update()
    window.addEventListener('scroll', schedule, { passive: true })
    window.addEventListener('resize', schedule)
    return () => {
      window.removeEventListener('scroll', schedule)
      window.removeEventListener('resize', schedule)
      if (frame) cancelAnimationFrame(frame)
    }
  }, [items])

  // Búsquedas ya vistas (la fila fue la actual): dejan de parpadear y quedan en blanco fijo.
  const [seen, setSeen] = useState(() => new Set())
  useEffect(() => {
    const ids = items[current]?.searched || []
    if (ids.length === 0) return
    setSeen((previous) => (ids.every((id) => previous.has(id)) ? previous : new Set([...previous, ...ids])))
  }, [current, items])

  const jumpTo = (position, smooth) => {
    const item = items[position]
    if (!item) return
    const top = item.element.getBoundingClientRect().top + window.scrollY - topBarHeight() - 12
    window.scrollTo({ top: Math.max(0, top), behavior: smooth ? 'smooth' : 'auto' })
  }

  const positionAt = (clientY) => {
    const rect = railRef.current.getBoundingClientRect()
    const ratio = Math.min(1, Math.max(0, (clientY - rect.top) / rect.height))
    return { position: Math.min(items.length - 1, Math.floor(ratio * items.length)), y: clientY - rect.top }
  }

  const onPointerDown = (event) => {
    event.preventDefault()
    draggingRef.current = true
    railRef.current.setPointerCapture(event.pointerId)
    const target = positionAt(event.clientY)
    setHover(target)
    jumpTo(target.position, event.pointerType === 'mouse')
  }

  const onPointerMove = (event) => {
    const target = positionAt(event.clientY)
    setHover(target)
    if (draggingRef.current) jumpTo(target.position, false)
  }

  const endDrag = (event) => {
    draggingRef.current = false
    if (event.pointerType !== 'mouse') setHover(null)
  }

  const trackCount = items.reduce((total, item) => total + item.indices.length, 0)
  if (trackCount < MIN_TRACKS) return null

  const hoverTracks = hover ? (items[hover.position]?.indices || []).map((index) => tracks[index]).filter(Boolean) : []
  const buttonClass = 'flex h-7 w-7 items-center justify-center rounded-full border border-line bg-surface/90 text-muted shadow-lg backdrop-blur transition-colors hover:border-line-strong hover:text-fg'

  return (
    <div
      className="sticky z-10 flex w-8 shrink-0 flex-col items-center gap-2 self-start py-3"
      style={{ top: topOffset, height: `calc(100vh - ${topOffset}px - var(--player-h, 0px))` }}
    >
      <button type="button" className={buttonClass} title="Ir a la primera fila" onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}>
        <ArrowUp size={14} />
      </button>

      <div
        ref={railRef}
        role="slider"
        aria-label="Navegar entre filas de pistas"
        aria-valuemin={1}
        aria-valuemax={items.length}
        aria-valuenow={current + 1}
        tabIndex={0}
        className="group relative min-h-0 w-7 flex-1 cursor-pointer touch-none select-none rounded-full py-1"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onPointerLeave={() => { if (!draggingRef.current) setHover(null) }}
        onKeyDown={(event) => {
          const step = { ArrowDown: 1, ArrowUp: -1, PageDown: 5, PageUp: -5 }[event.key]
          if (event.key === 'Home') jumpTo(0, true)
          else if (event.key === 'End') jumpTo(items.length - 1, true)
          else if (step) jumpTo(Math.min(items.length - 1, Math.max(0, current + step)), true)
          else return
          event.preventDefault()
        }}
      >
        <div className="pointer-events-none absolute inset-x-0 inset-y-1 flex flex-col">
          {items.map((item, position) => {
            const active = position === current
            const hovered = hover?.position === position
            const searched = item.searched.length > 0
            const unseen = searched && item.searched.some((id) => !seen.has(id))
            return (
              <span key={item.indices[0]} className="flex min-h-0 flex-1 items-center justify-center">
                <span
                  className={`block shrink-0 rounded-full transition-all duration-100 ${
                    item.downloaded
                      // Recién descargada: más gruesa y ancha, verde parpadeando, para encontrarla.
                      ? `rail-blink relative z-10 h-1 ${active ? 'w-6 bg-emerald-300' : hovered ? 'w-6 bg-emerald-300' : 'w-5 bg-emerald-400'}`
                      : item.noResults
                        // Sin resultados: roja y fija (no parpadea), igual de visible.
                        ? `relative z-10 h-1 ${active || hovered ? 'w-6 bg-red-300' : 'w-5 bg-red-400'}`
                      : searched && !active
                        // Con resultados: blanca; parpadea hasta que pasas por la fila.
                        ? `relative z-10 h-[2px] ${unseen ? 'rail-blink-white' : ''} ${hovered ? 'w-5 bg-fg' : 'w-3.5 bg-fg/90'}`
                      : active
                        ? 'relative z-10 h-[2px] w-5 bg-accent'
                        : hovered
                          // Gris más claro (blanco ya significa «con resultados»).
                          ? 'relative z-10 h-[2px] w-4 bg-muted'
                          : 'h-[2px] w-2.5 bg-dim/60 group-hover:w-3.5 group-hover:bg-muted'
                  }`}
                />
              </span>
            )
          })}
        </div>

        {hoverTracks.length > 0 && (
          <div
            className="pointer-events-none absolute right-full mr-2 flex max-w-[18rem] -translate-y-1/2 flex-col gap-0.5 whitespace-nowrap rounded-md border border-line bg-surface px-2.5 py-1 text-xs text-fg shadow-lg"
            style={{ top: hover.y }}
          >
            {hoverTracks.map((track, n) => (
              <span key={n} className="truncate">
                {n === 0 && <span className="mr-1.5 text-dim">{hover.position + 1}</span>}
                {track.track_name}
                {track.artists && <span className="text-muted"> · {track.artists}</span>}
              </span>
            ))}
          </div>
        )}
      </div>

      <span className="text-[10px] tabular-nums text-dim">{current + 1 > 0 ? current + 1 : '–'}/{items.length}</span>

      <button
        type="button"
        className={buttonClass}
        title="Ir a la última fila"
        onClick={() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'smooth' })}
      >
        <ArrowDown size={14} />
      </button>
    </div>
  )
}
