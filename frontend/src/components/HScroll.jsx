import { useCallback, useEffect, useRef, useState } from 'react'

const MIN_THUMB = 28

/**
 * Fila con scroll horizontal y barra propia (la nativa va oculta).
 *
 * - outerClassName: caja exterior (fondo, borde, márgenes…), p. ej. «seg mt-2».
 * - className: la fila que scrollea (flex, gap, alineación…). Recibe role/aria-*.
 * La rueda vertical también desplaza en horizontal, los bordes se difuminan cuando
 * queda contenido oculto y la barra se puede arrastrar o pulsar para saltar.
 */
export default function HScroll({ as: Tag = 'div', outerClassName = '', className = '', children, ...rest }) {
  const scrollerRef = useRef(null)
  const trackRef = useRef(null)
  const dragRef = useRef(null)
  const hideTimer = useRef(0)
  const [state, setState] = useState({ overflow: false, left: false, right: false, size: 0, offset: 0 })
  const [active, setActive] = useState(false)
  const [dragging, setDragging] = useState(false)

  const update = useCallback(() => {
    const el = scrollerRef.current
    const track = trackRef.current
    if (!el || !track) return
    const { scrollWidth, clientWidth, scrollLeft } = el
    const overflow = scrollWidth > clientWidth + 1
    // Con la barra oculta (sin desbordar) el track mide 0: usar el ancho que tendrá (left/right de 10px).
    const trackWidth = track.clientWidth || Math.max(0, clientWidth - 20)
    const size = overflow ? Math.max(MIN_THUMB, (clientWidth / scrollWidth) * trackWidth) : 0
    const max = scrollWidth - clientWidth
    const offset = overflow && max > 0 ? (scrollLeft / max) * (trackWidth - size) : 0
    setState((prev) => {
      const next = { overflow, left: scrollLeft > 1, right: scrollLeft < max - 1, size, offset }
      return Object.keys(next).every((key) => prev[key] === next[key]) ? prev : next
    })
  }, [])

  // Mostrar la barra un momento al desplazar (aunque el ratón no esté encima).
  const flash = useCallback(() => {
    setActive(true)
    window.clearTimeout(hideTimer.current)
    hideTimer.current = window.setTimeout(() => setActive(false), 900)
  }, [])

  useEffect(() => {
    const el = scrollerRef.current
    if (!el) return undefined
    update()
    const resize = new ResizeObserver(update)
    resize.observe(el)
    const observeChildren = () => {
      for (const child of el.children) resize.observe(child)
    }
    observeChildren()
    const mutation = new MutationObserver(() => {
      observeChildren()
      update()
    })
    mutation.observe(el, { childList: true, subtree: true, characterData: true })

    const onScroll = () => {
      update()
      flash()
    }
    // Rueda vertical → horizontal, solo si hay hacia dónde ir (si no, que scrollee la página).
    const onWheel = (event) => {
      if (event.ctrlKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return
      const max = el.scrollWidth - el.clientWidth
      if (max <= 0) return
      const delta = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaY
      if ((delta < 0 && el.scrollLeft <= 0) || (delta > 0 && el.scrollLeft >= max)) return
      event.preventDefault()
      el.scrollLeft += delta
    }
    el.addEventListener('scroll', onScroll, { passive: true })
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => {
      resize.disconnect()
      mutation.disconnect()
      el.removeEventListener('scroll', onScroll)
      el.removeEventListener('wheel', onWheel)
      window.clearTimeout(hideTimer.current)
    }
  }, [update, flash])

  const scrollToThumb = (thumbLeft) => {
    const el = scrollerRef.current
    const track = trackRef.current
    if (!el || !track) return
    const room = track.clientWidth - state.size
    const ratio = room > 0 ? Math.min(1, Math.max(0, thumbLeft / room)) : 0
    el.scrollLeft = ratio * (el.scrollWidth - el.clientWidth)
  }

  const onThumbDown = (event) => {
    event.preventDefault()
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    dragRef.current = { startX: event.clientX, startOffset: state.offset }
    setDragging(true)
  }
  const onThumbMove = (event) => {
    if (!dragRef.current) return
    scrollToThumb(dragRef.current.startOffset + event.clientX - dragRef.current.startX)
  }
  const onThumbUp = () => {
    dragRef.current = null
    setDragging(false)
  }
  const onTrackDown = (event) => {
    if (event.target !== event.currentTarget) return
    const rect = event.currentTarget.getBoundingClientRect()
    scrollToThumb(event.clientX - rect.left - state.size / 2)
  }

  const fade = state.overflow
    ? `linear-gradient(to right, ${state.left ? 'transparent, #000 28px' : '#000'}, ${state.right ? '#000 calc(100% - 28px), transparent' : '#000'})`
    : undefined
  const visible = state.overflow && (active || dragging)

  return (
    <div className={`hscroll group/hscroll relative min-w-0 ${outerClassName}`}>
      <Tag
        ref={scrollerRef}
        className={`hscroll-native-hidden w-full overflow-x-auto ${className}`}
        style={fade ? { maskImage: fade, WebkitMaskImage: fade } : undefined}
        {...rest}
      >
        {children}
      </Tag>
      <div
        ref={trackRef}
        aria-hidden="true"
        onPointerDown={onTrackDown}
        className={`hscroll-track ${visible ? 'is-visible' : ''} ${state.overflow ? '' : 'is-off'}`}
      >
        <div
          className={`hscroll-thumb ${dragging ? 'is-dragging' : ''}`}
          style={{ width: state.size, transform: `translateX(${state.offset}px)` }}
          onPointerDown={onThumbDown}
          onPointerMove={onThumbMove}
          onPointerUp={onThumbUp}
          onPointerCancel={onThumbUp}
        />
      </div>
    </div>
  )
}
