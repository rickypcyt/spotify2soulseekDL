import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowDown, ArrowUp } from 'lucide-react'

// Menos pistas que esto no necesitan navegador: la lista entra en pocas pantallas.
const MIN_TRACKS = 8

/** Alto de la barra superior fija: al saltar a una pista, que no quede tapada. */
function topBarHeight() {
  return document.querySelector('[data-top-bar]')?.getBoundingClientRect().height || 0
}

/**
 * Riel flotante a la derecha (al estilo del minimapa de Grok): una marca por pista
 * visible, la actual resaltada. Pasar el mouse muestra el nombre; clic o arrastre
 * salta a esa pista. Arriba y abajo, botones para ir al principio y al final.
 *
 * Lee las tarjetas del DOM (``[data-track-index]`` visibles dentro de ``containerRef``)
 * para respetar el orden real: descargadas e ignoradas solo cuentan si su sección
 * está abierta.
 */
export default function TrackScrubber({ containerRef, tracks }) {
  const [items, setItems] = useState([]) // [{ index, element }]
  const [current, setCurrent] = useState(-1) // posición en items
  const [hover, setHover] = useState(null) // { position, y }
  const railRef = useRef(null)
  const draggingRef = useRef(false)

  const collect = useCallback(() => {
    const root = containerRef.current
    if (!root) return
    const elements = [...root.querySelectorAll('[data-track-index]')].filter((el) => el.offsetParent !== null)
    setItems((previous) => (
      previous.length === elements.length && previous.every((item, i) => item.element === elements[i])
        ? previous
        : elements.map((element) => ({ index: Number(element.dataset.trackIndex), element }))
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
    observer.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] })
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

  if (items.length < MIN_TRACKS) return null

  const hoverTrack = hover ? tracks[items[hover.position]?.index] : null
  const buttonClass = 'flex h-7 w-7 items-center justify-center rounded-full border border-line bg-surface/90 text-muted shadow-lg backdrop-blur transition-colors hover:border-line-strong hover:text-fg'

  return (
    <div
      className="fixed right-1.5 z-20 flex flex-col items-center gap-2 sm:right-3"
      style={{ top: '50%', transform: 'translateY(-50%)', marginTop: 'calc(var(--player-h, 0px) / -2 + 2rem)' }}
    >
      <button type="button" className={buttonClass} title="Ir a la primera pista" onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}>
        <ArrowUp size={14} />
      </button>

      <div
        ref={railRef}
        role="slider"
        aria-label="Navegar entre pistas"
        aria-valuemin={1}
        aria-valuemax={items.length}
        aria-valuenow={current + 1}
        tabIndex={0}
        className="group relative w-7 cursor-pointer touch-none select-none rounded-full py-1"
        style={{ height: 'min(45vh, 360px)' }}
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
            return (
              <span key={item.index} className="flex min-h-0 flex-1 items-center justify-center">
                <span
                  className={`block h-[2px] shrink-0 rounded-full transition-all duration-100 ${
                    active ? 'relative z-10 w-5 bg-accent' : hovered ? 'relative z-10 w-4 bg-fg' : 'w-2.5 bg-dim/60 group-hover:w-3.5 group-hover:bg-muted'
                  }`}
                />
              </span>
            )
          })}
        </div>

        {hoverTrack && (
          <div
            className="pointer-events-none absolute right-full mr-2 max-w-[16rem] -translate-y-1/2 truncate whitespace-nowrap rounded-md border border-line bg-surface px-2.5 py-1 text-xs text-fg shadow-lg"
            style={{ top: hover.y }}
          >
            <span className="mr-1.5 text-dim">{hover.position + 1}</span>
            {hoverTrack.track_name}
            {hoverTrack.artists && <span className="text-muted"> · {hoverTrack.artists}</span>}
          </div>
        )}
      </div>

      <span className="text-[10px] tabular-nums text-dim">{current + 1 > 0 ? current + 1 : '–'}/{items.length}</span>

      <button
        type="button"
        className={buttonClass}
        title="Ir a la última pista"
        onClick={() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'smooth' })}
      >
        <ArrowDown size={14} />
      </button>
    </div>
  )
}
