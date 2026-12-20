import { useEffect, useRef } from 'react'

export const ZOOM_LEVELS = [4, 6, 8, 12, 16, 24, 32] // segundos visibles en la vista con zoom

const PLAYHEAD = '#FF3B30'
const CUE = '#FFD23F'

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

// Colores por banda: graves rojo-naranja, medios verde, agudos azul. Mezclados
// según el peso de cada banda, como una onda espectral.
const BAND_LOW = [255, 46, 28]
const BAND_MID = [86, 232, 74]
const BAND_HIGH = [56, 140, 255]

/** Color de una columna a partir de sus tres bandas; `light` aclara hacia blanco. */
function spectral(lo, mi, hi, light = 0) {
  const wl = lo * lo
  const wm = mi * mi
  const wh = hi * hi
  const sum = wl + wm + wh || 1
  let r = (BAND_LOW[0] * wl + BAND_MID[0] * wm + BAND_HIGH[0] * wh) / sum
  let g = (BAND_LOW[1] * wl + BAND_MID[1] * wm + BAND_HIGH[1] * wh) / sum
  let b = (BAND_LOW[2] * wl + BAND_MID[2] * wm + BAND_HIGH[2] * wh) / sum
  const max = Math.max(r, g, b, 1)
  r = (r / max) * 255
  g = (g / max) * 255
  b = (b / max) * 255
  if (light) {
    r += (255 - r) * light
    g += (255 - g) * light
    b += (255 - b) * light
  }
  return `rgb(${r | 0},${g | 0},${b | 0})`
}

/** Una columna de onda: contorno en color espectral y un núcleo más claro (los graves). */
function drawColumn(ctx, x, w, mid, peaks, from, to) {
  const amp = peakAt(peaks.amp, from, to)
  if (amp <= 0.002) return
  const lo = peakAt(peaks.low, from, to)
  const mi = peakAt(peaks.mid, from, to)
  const hi = peakAt(peaks.high, from, to)
  const h = amp * mid * 0.96
  ctx.fillStyle = spectral(lo, mi, hi)
  ctx.fillRect(x, mid - h, w, h * 2)
  const core = Math.min(h, lo * mid * 0.8)
  if (core > 1) {
    ctx.fillStyle = spectral(lo, mi * 0.6, hi * 0.4, 0.35)
    ctx.fillRect(x, mid - core, w, core * 2)
  }
}

function drawGrid(ctx, { width, height, center, now, secPerPx, bpm, anchor, dpr }) {
  if (!bpm) return
  const beat = 60 / bpm
  const firstT = now - center * secPerPx
  const lastT = now + (width - center) * secPerPx
  let n = Math.ceil((firstT - anchor) / beat)
  for (let t = anchor + n * beat; t <= lastT; t += beat, n++) {
    const x = Math.round(center + (t - now) / secPerPx)
    const bar = ((n % 4) + 4) % 4 === 0
    ctx.fillStyle = bar ? 'rgba(255,255,255,0.32)' : 'rgba(255,255,255,0.11)'
    ctx.fillRect(x, 0, bar ? dpr : Math.max(1, dpr / 2), height)
  }
}

function drawMarker(ctx, x, height, color, dpr) {
  ctx.fillStyle = color
  ctx.fillRect(x - dpr / 2, 0, dpr, height)
  const s = 5 * dpr
  ctx.beginPath()
  ctx.moveTo(x - s, 0)
  ctx.lineTo(x + s, 0)
  ctx.lineTo(x, s * 1.2)
  ctx.closePath()
  ctx.fill()
}

/**
 * Onda con zoom que se desplaza bajo un cabezal fijo. Arrastrar mueve la pista; la rueda
 * cambia el zoom. Con BPM dibuja la rejilla de beats anclada al cue.
 */
export function ZoomWaveform({ deck, active, bpm, zoom, onZoom, accent, label, empty }) {
  const canvasRef = useRef(null)
  const dragRef = useRef(null)

  useCanvasLoop(
    canvasRef,
    active,
    () => `${deck.peaks ? deck.peaks.amp.length : 0}|${deck.getTime().toFixed(3)}|${deck.cue}|${zoom}|${bpm}`,
    (ctx, width, height, dpr) => {
      ctx.fillStyle = '#0B0B0C'
      ctx.fillRect(0, 0, width, height)
      const mid = height / 2
      const center = Math.round(width * 0.4)
      const peaks = deck.peaks
      if (peaks) {
        const now = deck.getTime()
        const secPerPx = zoom / width
        drawGrid(ctx, { width, height, center, now, secPerPx, bpm, anchor: deck.cue, dpr })
        const step = Math.max(1, Math.round(dpr))
        for (let x = 0; x < width; x += step) {
          const t = now + (x - center) * secPerPx
          const from = Math.floor(t * peaks.perSecond)
          const to = Math.floor((t + secPerPx * step) * peaks.perSecond)
          if (to < 0 || from >= peaks.amp.length) continue
          drawColumn(ctx, x, step, mid, peaks, from, to)
        }
        // Lo ya sonado, algo apagado.
        ctx.fillStyle = 'rgba(11,11,12,0.35)'
        ctx.fillRect(0, 0, center, height)
        const cueX = center + (deck.cue - now) / secPerPx
        if (cueX >= 0 && cueX <= width) drawMarker(ctx, cueX, height, CUE, dpr)
      }
      ctx.fillStyle = 'rgba(255,255,255,0.06)'
      ctx.fillRect(0, Math.round(mid), width, 1)
      // Cabezal
      ctx.fillStyle = PLAYHEAD
      ctx.fillRect(center - dpr, 0, 2 * dpr, height)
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
    const secPerCssPx = zoom / event.currentTarget.clientWidth
    deck.seek(drag.time - (event.clientX - drag.x) * secPerCssPx)
  }
  const endDrag = () => { dragRef.current = null }

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return undefined
    const onWheel = (event) => {
      event.preventDefault()
      onZoom(event.deltaY > 0 ? 1 : -1)
    }
    canvas.addEventListener('wheel', onWheel, { passive: false })
    return () => canvas.removeEventListener('wheel', onWheel)
  }, [onZoom])

  return (
    <div className="relative pl-6">
      <span
        className="pointer-events-none absolute left-0 top-0 z-10 flex h-full w-6 items-center justify-center text-xs font-bold text-black"
        style={{ backgroundColor: accent }}
      >
        {label}
      </span>
      {empty && (
        <span className="pointer-events-none absolute inset-0 left-6 z-10 flex items-center justify-center text-[11px] uppercase tracking-[0.2em] text-white/25">
          {empty}
        </span>
      )}
      <canvas
        ref={canvasRef}
        className={`block h-28 w-full touch-none ${deck.peaks ? 'cursor-grab active:cursor-grabbing' : ''}`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        title="Arrastra para mover la pista · rueda: zoom"
      />
    </div>
  )
}

/** La pista entera: lo ya sonado oscurecido, marcas por minuto, cabezal y cue. Clic o arrastre para saltar. */
export function OverviewWaveform({ deck, active }) {
  const canvasRef = useRef(null)
  const cacheRef = useRef(null) // { peaks, width, height, canvas }
  const draggingRef = useRef(false)

  useCanvasLoop(
    canvasRef,
    active,
    () => `${deck.peaks ? deck.peaks.amp.length : 0}|${deck.getTime().toFixed(2)}|${deck.cue}`,
    (ctx, width, height, dpr) => {
      ctx.fillStyle = '#0B0B0C'
      ctx.fillRect(0, 0, width, height)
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
          drawColumn(octx, x, 1, mid, peaks, Math.floor(x * perPx), Math.floor((x + 1) * perPx))
        }
        cache = { peaks, width, height, canvas: off }
        cacheRef.current = cache
      }
      ctx.drawImage(cache.canvas, 0, 0)
      const duration = peaks.duration || 1
      // Marcas de minuto
      ctx.fillStyle = 'rgba(255,255,255,0.22)'
      for (let m = 60; m < duration; m += 60) {
        const x = Math.round((m / duration) * width)
        ctx.fillRect(x, height - 4 * dpr, dpr, 4 * dpr)
        ctx.fillRect(x, 0, dpr, 3 * dpr)
      }
      const playX = (deck.getTime() / duration) * width
      ctx.fillStyle = 'rgba(11,11,12,0.62)'
      ctx.fillRect(0, 0, playX, height)
      drawMarker(ctx, (deck.cue / duration) * width, height, CUE, dpr)
      ctx.fillStyle = PLAYHEAD
      ctx.fillRect(playX - dpr, 0, 2 * dpr, height)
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
      className={`block h-10 w-full touch-none ${deck.peaks ? 'cursor-pointer' : ''}`}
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
      const left = Math.max(0, deck.duration - now)
      if (elapsedRef.current) elapsedRef.current.textContent = formatTime(now)
      if (remainingRef.current) {
        remainingRef.current.textContent = `-${formatTime(left)}`
        // Últimos 30 s: aviso en rojo, como en las consolas.
        remainingRef.current.style.color = deck.duration && left < 30 ? PLAYHEAD : ''
      }
    }
    tick()
    return () => cancelAnimationFrame(frame)
  }, [deck, active])
  return (
    <div className="flex items-baseline gap-3 font-mono tabular-nums">
      <span ref={remainingRef} className="text-xl leading-none text-white">-0:00.0</span>
      <span ref={elapsedRef} className="text-xs leading-none text-white/45">0:00.0</span>
    </div>
  )
}

function formatTime(seconds) {
  const safe = Number.isFinite(seconds) ? Math.max(0, seconds) : 0
  const minutes = Math.floor(safe / 60)
  const rest = safe - minutes * 60
  return `${minutes}:${rest.toFixed(1).padStart(4, '0')}`
}
