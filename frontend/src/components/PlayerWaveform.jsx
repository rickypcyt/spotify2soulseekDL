import { useEffect, useRef, useState } from 'react'
import { FONT_MONO } from '../constants'
import { DEMO_MODE, request } from '../api/client'

const BAR_CSS_PX = 2 // ancho de cada barra
const GAP_CSS_PX = 1 // separación entre barras
const CACHE_LIMIT = 12

// Ondas ya calculadas por URL: volver a una canción no la decodifica otra vez.
const bandsCache = new Map()
// Versión del análisis: súbela si cambias waveformBands.worker.js y las ondas guardadas
// en la base de datos se recalculan.
const WAVEFORM_VERSION = 1

// Espera antes de analizar: la canción arranca primero, sin competir con la descarga.
const START_DELAY_MS = 2000

/**
 * Decodifica con un OfflineAudioContext: no abre la salida de audio, así que no
 * reconfigura la tarjeta de sonido ni corta lo que está sonando (un AudioContext normal
 * sí puede hacerlo en Windows). 44,1 kHz: la calibración del análisis asume ese rango.
 */
function decodeOffline(data) {
  const Ctx = window.OfflineAudioContext || window.webkitOfflineAudioContext
  return new Ctx(1, 1, 44100).decodeAudioData(data)
}

function formatTime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00'
  const total = Math.floor(seconds)
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}

// Un solo worker para todas las canciones; cada análisis lleva su id.
let worker = null
let nextJob = 0
const jobs = new Map()

function analyzeInWorker(decoded) {
  if (!worker) {
    worker = new Worker(new URL('../player/waveformBands.worker.js', import.meta.url), { type: 'module' })
    worker.onmessage = (event) => {
      const { id, result, error } = event.data
      const job = jobs.get(id)
      if (!job) return
      jobs.delete(id)
      if (error) job.reject(new Error(error))
      else job.resolve(result)
    }
  }
  // Copia de cada canal (memcpy) que se transfiere sin más copias; la mezcla a mono
  // se hace en el worker, fuera del hilo principal.
  const channels = [decoded.getChannelData(0).slice()]
  if (decoded.numberOfChannels > 1) channels.push(decoded.getChannelData(1).slice())
  const id = ++nextJob
  return new Promise((resolve, reject) => {
    jobs.set(id, { resolve, reject })
    worker.postMessage({ id, channels, sampleRate: decoded.sampleRate }, channels.map((c) => c.buffer))
  })
}

/** Clave estable de una pista: su URL sin el token de emparejamiento. */
function waveformKey(url) {
  try {
    const parsed = new URL(url, window.location.href)
    parsed.searchParams.delete('agent_token')
    return `${parsed.pathname}${parsed.search}`
  } catch {
    return url
  }
}

// Formato guardado: [perSecond, duration] en Float32 y luego h, low, mid, high en bytes
// (0..255). Unos 20 KB por canción de 4 minutos.
function encodeBands(bands) {
  const n = bands.h.length
  const out = new Uint8Array(8 + n * 4)
  new Float32Array(out.buffer, 0, 2).set([bands.perSecond, bands.duration])
  ;[bands.h, bands.low, bands.mid, bands.high].forEach((values, band) => {
    const offset = 8 + band * n
    for (let i = 0; i < n; i++) out[offset + i] = Math.round(Math.min(1, Math.max(0, values[i])) * 255)
  })
  return out
}

function decodeBands(buffer) {
  if (buffer.byteLength < 12 || (buffer.byteLength - 8) % 4 !== 0) return null
  const [perSecond, duration] = new Float32Array(buffer.slice(0, 8))
  if (!(perSecond > 0) || !(duration > 0)) return null
  const n = (buffer.byteLength - 8) / 4
  const bytes = new Uint8Array(buffer, 8)
  const band = (index) => Float32Array.from(bytes.subarray(index * n, (index + 1) * n), (v) => v / 255)
  return { h: band(0), low: band(1), mid: band(2), high: band(3), perSecond, duration }
}

async function loadSaved(url, signal) {
  if (DEMO_MODE) return null
  try {
    const response = await request(`/api/storage/waveform?v=${WAVEFORM_VERSION}&key=${encodeURIComponent(waveformKey(url))}`, { signal })
    if (!response.ok) return null
    return decodeBands(await response.arrayBuffer())
  } catch {
    return null
  }
}

function saveBands(url, bands) {
  if (DEMO_MODE) return
  request(`/api/storage/waveform?v=${WAVEFORM_VERSION}&key=${encodeURIComponent(waveformKey(url))}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: encodeBands(bands),
  }).catch(() => {
    // sin guardar: la próxima vez se vuelve a calcular
  })
}

/** Descarga y decodifica la pista para sacar su onda. null mientras carga o si falla. */
function useBands(url) {
  const [state, setState] = useState(() => ({ url, bands: bandsCache.get(url) || null }))
  const current = state.url === url ? state.bands : bandsCache.get(url) || null

  useEffect(() => {
    if (!url || bandsCache.has(url)) return undefined
    const controller = new AbortController()
    const remember = (bands) => {
      bandsCache.set(url, bands)
      if (bandsCache.size > CACHE_LIMIT) bandsCache.delete(bandsCache.keys().next().value)
      setState({ url, bands })
    }
    let timer = 0
    ;(async () => {
      // Ya guardada en la base de datos: sale al instante, sin descargar ni analizar.
      const saved = await loadSaved(url, controller.signal)
      if (controller.signal.aborted) return
      if (saved) {
        remember(saved)
        return
      }
      timer = setTimeout(analyze, START_DELAY_MS)
    })()
    async function analyze() {
      try {
        const response = await fetch(url, { signal: controller.signal })
        if (!response.ok) return
        const data = await response.arrayBuffer()
        if (controller.signal.aborted) return
        const decoded = await decodeOffline(data)
        if (controller.signal.aborted) return
        const bands = await analyzeInWorker(decoded)
        if (controller.signal.aborted) return
        // Se guarda con la precisión con que se leerá después, así se ve igual siempre.
        const stored = decodeBands(encodeBands(bands).buffer)
        remember(stored)
        saveBands(url, stored)
      } catch {
        // sin onda: se queda la barra de progreso lisa
      }
    }
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [url])

  return current
}

/** Barras ya resumidas para un ancho dado: altura 0..1 y color RGB por barra. */
function summarize(bands, bars) {
  const out = new Array(bars)
  const per = bands.h.length / bars
  for (let i = 0; i < bars; i++) {
    const from = Math.floor(i * per)
    const to = Math.min(bands.h.length, Math.max(from + 1, Math.floor((i + 1) * per)))
    let h = 0, lo = 0, md = 0, hi = 0
    for (let j = from; j < to; j++) {
      if (bands.h[j] > h) h = bands.h[j]
      if (bands.low[j] > lo) lo = bands.low[j]
      if (bands.mid[j] > md) md = bands.mid[j]
      if (bands.high[j] > hi) hi = bands.high[j]
    }
    // Graves → rojo, medios → verde, agudos → azul. Las bandas ya vienen en una escala
    // fija, así que el tono dice cuánto pesa cada una; se estira al canal dominante
    // solo para que el color se vea vivo.
    const top = Math.max(lo, md, hi)
    if (!top) {
      out[i] = { h, r: 90, g: 90, b: 90 }
      continue
    }
    const shape = (v) => Math.round(255 * Math.pow(v / top, 1.4))
    out[i] = { h, r: shape(lo), g: shape(md), b: shape(hi) }
  }
  return out
}

/**
 * Onda de la canción con colores por frecuencia. Lo ya sonado se oscurece y una línea
 * blanca marca la posición. Clic o arrastre para saltar: mientras se arrastra solo se
 * mueve la marca, y el audio salta una vez al soltar.
 */
export default function PlayerWaveform({ streamUrl, currentTime, duration, onSeek, className = '' }) {
  const bands = useBands(streamUrl)
  const canvasRef = useRef(null)
  const barsRef = useRef(null) // { bands, count, bars }
  const [hover, setHover] = useState(null) // 0..1 bajo el puntero
  const [drag, setDrag] = useState(null) // 0..1 mientras se arrastra
  const draggingRef = useRef(false)

  const total = duration || bands?.duration || 0
  const shownRatio = drag ?? (total ? Math.min(1, currentTime / total) : 0)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return undefined
    const draw = () => {
      const dpr = window.devicePixelRatio || 1
      const width = Math.round(canvas.clientWidth * dpr)
      const height = Math.round(canvas.clientHeight * dpr)
      if (!width || !height) return
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width
        canvas.height = height
      }
      const ctx = canvas.getContext('2d')
      ctx.clearRect(0, 0, width, height)
      const playX = shownRatio * width
      const hoverX = hover !== null ? hover * width : -1
      const mid = height / 2

      if (!bands) {
        // Mientras carga: barra fina
        const y = Math.round(mid - dpr)
        ctx.fillStyle = 'rgba(255,255,255,0.22)'
        ctx.fillRect(0, y, width, 2 * dpr)
        ctx.fillStyle = 'rgba(255,255,255,0.85)'
        ctx.fillRect(0, y, playX, 2 * dpr)
        return
      }

      const step = (BAR_CSS_PX + GAP_CSS_PX) * dpr
      const barW = BAR_CSS_PX * dpr
      const count = Math.max(1, Math.floor(width / step))
      let cache = barsRef.current
      if (!cache || cache.bands !== bands || cache.count !== count) {
        cache = { bands, count, bars: summarize(bands, count) }
        barsRef.current = cache
      }
      for (let i = 0; i < count; i++) {
        const { h, r, g, b } = cache.bars[i]
        const x = i * step
        const barH = Math.max(dpr, h * height * 0.96)
        const played = x + barW <= playX
        const hovered = !played && hoverX >= 0 && x < hoverX
        ctx.fillStyle = `rgba(${r},${g},${b},${played ? 0.35 : hovered ? 1 : 0.9})`
        ctx.fillRect(x, mid - barH / 2, barW, barH)
      }
      // Cabezal
      ctx.fillStyle = '#FFFFFF'
      ctx.fillRect(Math.round(playX - dpr), 0, 2 * dpr, height)
    }
    draw()
    const observer = new ResizeObserver(draw)
    observer.observe(canvas)
    return () => observer.disconnect()
  }, [bands, shownRatio, hover])

  const ratioAt = (event) => {
    const rect = event.currentTarget.getBoundingClientRect()
    return Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width))
  }

  const finish = (event) => {
    if (!draggingRef.current) return
    draggingRef.current = false
    const ratio = ratioAt(event)
    setDrag(null)
    if (total) onSeek(ratio * total)
  }

  const onKeyDown = (event) => {
    if (!total) return
    const delta = event.key === 'ArrowRight' ? 5 : event.key === 'ArrowLeft' ? -5 : 0
    if (!delta) return
    event.preventDefault()
    onSeek(Math.min(total, Math.max(0, currentTime + delta)))
  }

  const labelRatio = drag ?? hover
  return (
    <div className={`flex w-full items-center gap-3 ${className}`}>
      <span className="w-10 shrink-0 text-right text-[11px] tabular-nums text-muted" style={{ fontFamily: FONT_MONO }}>
        {formatTime(drag !== null ? drag * total : currentTime)}
      </span>
      <div className="relative h-full min-w-0 flex-1 rounded-lg border border-line bg-[#0b0c0e] px-2 py-1.5">
        <canvas
          ref={canvasRef}
          role="slider"
          tabIndex={0}
          aria-label="Posición de reproducción"
          aria-valuemin={0}
          aria-valuemax={Math.round(total)}
          aria-valuenow={Math.round(currentTime)}
          aria-valuetext={`${formatTime(currentTime)} de ${formatTime(total)}`}
          className={`block h-full w-full touch-none outline-none focus-visible:ring-2 focus-visible:ring-accent/60 ${total ? 'cursor-pointer' : ''}`}
          onKeyDown={onKeyDown}
          onPointerDown={(event) => {
            if (!total) return
            event.currentTarget.setPointerCapture(event.pointerId)
            draggingRef.current = true
            setDrag(ratioAt(event))
          }}
          onPointerMove={(event) => {
            const ratio = ratioAt(event)
            setHover(ratio)
            if (draggingRef.current) setDrag(ratio)
          }}
          onPointerLeave={() => setHover(null)}
          onPointerUp={finish}
          onPointerCancel={() => {
            draggingRef.current = false
            setDrag(null)
          }}
        />
        {labelRatio !== null && total > 0 && (
          <span
            className="pointer-events-none absolute -top-6 -translate-x-1/2 rounded bg-sunken px-1.5 py-0.5 text-[10px] tabular-nums text-fg shadow"
            style={{ left: `${labelRatio * 100}%`, fontFamily: FONT_MONO }}
          >
            {formatTime(labelRatio * total)}
          </span>
        )}
      </div>
      <span className="w-10 shrink-0 text-[11px] tabular-nums text-muted" style={{ fontFamily: FONT_MONO }}>
        {formatTime(total)}
      </span>
    </div>
  )
}
