import { useEffect, useRef } from 'react'

const ZOOM_SECONDS = 12 // ancho de la vista con zoom (6 s a cada lado del cabezal)

/**
 * Bucle de dibujo de un canvas: ajusta su resolución al tamaño real (y a la densidad
 * de píxeles) y redibuja en cada frame solo si `stamp()` cambió. Parado si no está activo.
 */
function useCanvasLoop(canvasRef, active, stamp, render) {
  const stampRef = useRef(stamp)
  const renderRef = useRef(render)
  useEffect(() => {
    stampRef.current = stamp
    renderRef.current = render
  })

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !active) return undefined
    let frame = 0
    let last = ''
    const tick = () => {
      frame = requestAnimationFrame(tick)
      const dpr = window.devicePixelRatio || 1
      const width = Math.round(canvas.clientWidth * dpr)
      const height = Math.round(canvas.clientHeight * dpr)
      if (!width || !height) return
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width
        canvas.height = height
        last = ''
      }
      const key = `${width}x${height}|${stampRef.current()}`
      if (key === last) return
      last = key
      renderRef.current(canvas.getContext('2d'), width, height, dpr)
    }
    tick()
    return () => cancelAnimationFrame(frame)
  }, [canvasRef, active])
}

function peakAt(values, from, to) {
  let max = 0
  const end = Math.min(values.length, Math.max(from + 1, to))
  for (let i = Math.max(0, from); i < end; i++) if (values[i] > max) max = values[i]
  return max
}

/** Onda con zoom que se desplaza bajo un cabezal fijo en el centro. Arrastrar mueve la pista. */
export function ZoomWaveform({ deck, colors, active, label }) {
  const canvasRef = useRef(null)
  const dragRef = useRef(null)

  useCanvasLoop(
    canvasRef,
    active,
    () => `${deck.peaks ? deck.peaks.amp.length : 0}|${deck.getTime().toFixed(3)}|${deck.cue}`,
    (ctx, width, height, dpr) => {
      ctx.clearRect(0, 0, width, height)
      const mid = height / 2
      const peaks = deck.peaks
      if (peaks) {
        const now = deck.getTime()
        const secPerPx = ZOOM_SECONDS / width
        const center = width / 2
        for (let x = 0; x < width; x++) {
          const t = now + (x - center) * secPerPx
          const from = Math.floor(t * peaks.perSecond)
          const to = Math.floor((t + secPerPx) * peaks.perSecond)
          if (to < 0 || from >= peaks.amp.length) continue
          const played = x < center
          const amp = peakAt(peaks.amp, from, to) * mid * 0.95
          const low = peakAt(peaks.low, from, to) * mid * 0.95
          ctx.globalAlpha = played ? 0.35 : 0.9
          ctx.fillStyle = colors.wave
          ctx.fillRect(x, mid - amp, 1, amp * 2)
          ctx.fillStyle = colors.low
          ctx.fillRect(x, mid - low, 1, low * 2)
        }
        ctx.globalAlpha = 1
        // Punto de cue
        const cueX = center + (deck.cue - now) / secPerPx
        if (cueX >= 0 && cueX <= width) {
          ctx.fillStyle = '#F97316'
          ctx.fillRect(cueX - dpr, 0, 2 * dpr, height)
        }
      }
      // Cabezal
      ctx.fillStyle = '#FFFFFF'
      ctx.fillRect(width / 2 - dpr, 0, 2 * dpr, height)
      // Línea central
      ctx.fillStyle = 'rgba(255,255,255,0.08)'
      ctx.fillRect(0, mid, width, 1)
    },
  )

  const onPointerDown = (event) => {
    if (!deck.peaks) return
    event.currentTarget.setPointerCapture(event.pointerId)
    dragRef.current = { x: event.clientX, time: deck.getTime() }
  }
  const onPointerMove = (event) => {
    const drag = dragRef.current
    if (!drag) return
    const secPerCssPx = ZOOM_SECONDS / event.currentTarget.clientWidth
    deck.seek(drag.time - (event.clientX - drag.x) * secPerCssPx)
  }
  const endDrag = () => { dragRef.current = null }

  return (
    <div className="relative">
      <span className="pointer-events-none absolute left-2 top-1 text-[10px] font-semibold tracking-wider" style={{ color: colors.wave }}>
        {label}
      </span>
      <canvas
        ref={canvasRef}
        className={`block h-24 w-full touch-none ${deck.peaks ? 'cursor-grab active:cursor-grabbing' : ''}`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      />
    </div>
  )
}

/** La pista entera: lo ya sonado oscurecido, el cabezal y el cue. Clic o arrastre para saltar. */
export function OverviewWaveform({ deck, colors, active }) {
  const canvasRef = useRef(null)
  const cacheRef = useRef(null) // { peaks, width, height, canvas }
  const draggingRef = useRef(false)

  useCanvasLoop(
    canvasRef,
    active,
    () => `${deck.peaks ? deck.peaks.amp.length : 0}|${deck.getTime().toFixed(2)}|${deck.cue}`,
    (ctx, width, height, dpr) => {
      ctx.clearRect(0, 0, width, height)
      const peaks = deck.peaks
      if (!peaks) return
      let cache = cacheRef.current
      if (!cache || cache.peaks !== peaks || cache.width !== width || cache.height !== height) {
        const off = document.createElement('canvas')
        off.width = width
        off.height = height
        const octx = off.getContext('2d')
        const mid = height / 2
        const perPx = peaks.amp.length / width
        for (let x = 0; x < width; x++) {
          const from = Math.floor(x * perPx)
          const to = Math.floor((x + 1) * perPx)
          const amp = peakAt(peaks.amp, from, to) * mid * 0.95
          const low = peakAt(peaks.low, from, to) * mid * 0.95
          octx.fillStyle = colors.wave
          octx.fillRect(x, mid - amp, 1, amp * 2)
          octx.fillStyle = colors.low
          octx.fillRect(x, mid - low, 1, low * 2)
        }
        cache = { peaks, width, height, canvas: off }
        cacheRef.current = cache
      }
      ctx.drawImage(cache.canvas, 0, 0)
      const duration = peaks.duration || 1
      const playX = (deck.getTime() / duration) * width
      ctx.fillStyle = 'rgba(12,13,15,0.6)'
      ctx.fillRect(0, 0, playX, height)
      const cueX = (deck.cue / duration) * width
      ctx.fillStyle = '#F97316'
      ctx.fillRect(cueX - dpr / 2, 0, dpr, height)
      ctx.fillStyle = '#FFFFFF'
      ctx.fillRect(playX - dpr / 2, 0, 1.5 * dpr, height)
    },
  )

  const seekTo = (event) => {
    if (!deck.peaks) return
    const rect = event.currentTarget.getBoundingClientRect()
    const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width))
    deck.seek(ratio * deck.peaks.duration)
  }

  return (
    <canvas
      ref={canvasRef}
      className={`block h-12 w-full touch-none rounded bg-sunken ${deck.peaks ? 'cursor-pointer' : ''}`}
      onPointerDown={(event) => {
        if (!deck.peaks) return
        event.currentTarget.setPointerCapture(event.pointerId)
        draggingRef.current = true
        seekTo(event)
      }}
      onPointerMove={(event) => { if (draggingRef.current) seekTo(event) }}
      onPointerUp={() => { draggingRef.current = false }}
      onPointerCancel={() => { draggingRef.current = false }}
    />
  )
}

/** Tiempo transcurrido y restante, actualizado por frame sin redibujar React. */
export function DeckClock({ deck, active }) {
  const elapsedRef = useRef(null)
  const remainingRef = useRef(null)
  useEffect(() => {
    if (!active) return undefined
    let frame = 0
    const tick = () => {
      frame = requestAnimationFrame(tick)
      const now = deck.getTime()
      if (elapsedRef.current) elapsedRef.current.textContent = formatTime(now)
      if (remainingRef.current) remainingRef.current.textContent = `-${formatTime(Math.max(0, deck.duration - now))}`
    }
    tick()
    return () => cancelAnimationFrame(frame)
  }, [deck, active])
  return (
    <div className="flex items-baseline gap-2 font-mono tabular-nums">
      <span ref={elapsedRef} className="text-base text-fg">0:00.0</span>
      <span ref={remainingRef} className="text-xs text-muted">-0:00.0</span>
    </div>
  )
}

function formatTime(seconds) {
  const safe = Number.isFinite(seconds) ? Math.max(0, seconds) : 0
  const minutes = Math.floor(safe / 60)
  const rest = safe - minutes * 60
  return `${minutes}:${rest.toFixed(1).padStart(4, '0')}`
}
