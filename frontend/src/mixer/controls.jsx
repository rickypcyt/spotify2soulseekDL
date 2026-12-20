import { useEffect, useRef } from 'react'

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v))

/**
 * Conversión valor ↔ posición 0..1 con un punto central opcional (`center`) que cae en 0.5,
 * para rangos asimétricos como el EQ (-30..+6 dB con 0 dB arriba del todo).
 */
function toPos(value, min, max, center) {
  if (center === undefined) return (value - min) / (max - min)
  return value <= center ? 0.5 * (value - min) / (center - min) : 0.5 + 0.5 * (value - center) / (max - center)
}
function fromPos(pos, min, max, center) {
  const p = clamp(pos, 0, 1)
  if (center === undefined) return min + p * (max - min)
  return p <= 0.5 ? min + (p / 0.5) * (center - min) : center + ((p - 0.5) / 0.5) * (max - center)
}
function snap(value, step) {
  return step ? Math.round(value / step) * step : value
}

/** Arrastre relativo: el control no salta al clicar; Shift = ajuste fino. */
function useRelativeDrag({ value, min, max, center, step, onChange, pixels, axis }) {
  const ref = useRef(null)
  const onPointerDown = (event) => {
    if (event.button !== 0) return
    event.currentTarget.setPointerCapture(event.pointerId)
    event.currentTarget.focus()
    ref.current = { start: axis === 'x' ? event.clientX : event.clientY, pos: toPos(value, min, max, center) }
  }
  const onPointerMove = (event) => {
    const drag = ref.current
    if (!drag) return
    const now = axis === 'x' ? event.clientX : event.clientY
    const delta = (axis === 'x' ? now - drag.start : drag.start - now) / pixels
    const fine = event.shiftKey ? 0.2 : 1
    const next = snap(fromPos(drag.pos + delta * fine, min, max, center), step)
    onChange(clamp(next, min, max))
  }
  const end = () => { ref.current = null }
  return { onPointerDown, onPointerMove, onPointerUp: end, onPointerCancel: end }
}

function keyStep({ value, min, max, step, onChange, reset }) {
  return (event) => {
    const big = (max - min) / 20
    const inc = event.shiftKey ? step || big / 5 : big
    if (event.key === 'ArrowUp' || event.key === 'ArrowRight') onChange(clamp(snap(value + inc, step), min, max))
    else if (event.key === 'ArrowDown' || event.key === 'ArrowLeft') onChange(clamp(snap(value - inc, step), min, max))
    else if (event.key === 'Home' || event.key === 'Delete' || event.key === 'Backspace') onChange(reset)
    else return
    event.preventDefault()
  }
}

const SWEEP = 270
function polar(cx, cy, r, deg) {
  const rad = ((deg - 90) * Math.PI) / 180
  return [cx + r * Math.cos(rad), cy + r * Math.sin(rad)]
}
function arc(cx, cy, r, from, to) {
  const [x1, y1] = polar(cx, cy, r, from)
  const [x2, y2] = polar(cx, cy, r, to)
  const large = Math.abs(to - from) > 180 ? 1 : 0
  const sweep = to > from ? 1 : 0
  return `M ${x1} ${y1} A ${r} ${r} 0 ${large} ${sweep} ${x2} ${y2}`
}

/**
 * Knob giratorio: arrastrar en vertical, doble clic vuelve al valor por defecto.
 * Con `center` el arco se dibuja desde arriba (bipolar: EQ, filtro).
 */
export function Knob({ label, value, min, max, center, step, reset = 0, onChange, color, format, size = 38 }) {
  const handlers = useRelativeDrag({ value, min, max, center, step, onChange, pixels: 180, axis: 'y' })
  const pos = clamp(toPos(value, min, max, center), 0, 1)
  const angle = -SWEEP / 2 + pos * SWEEP
  const startAngle = center !== undefined ? 0 : -SWEEP / 2
  const c = size / 2
  const r = c - 3
  const [px, py] = polar(c, c, r - 7, angle)
  const [ix, iy] = polar(c, c, r - 14 > 2 ? r - 14 : 2, angle)
  const atRest = Math.abs(value - reset) < 1e-6
  return (
    <div className="flex select-none flex-col items-center gap-0.5">
      <div
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={value}
        title={`${label}: ${format ? format(value) : value} · doble clic: reset · Shift: fino`}
        className="cursor-ns-resize touch-none rounded-full outline-none focus-visible:ring-1 focus-visible:ring-white/40"
        onDoubleClick={() => onChange(reset)}
        onKeyDown={keyStep({ value, min, max, step, onChange, reset })}
        {...handlers}
      >
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
          <path d={arc(c, c, r, -SWEEP / 2, SWEEP / 2)} stroke="#2C2C31" strokeWidth="3" fill="none" strokeLinecap="round" />
          {Math.abs(angle - startAngle) > 0.5 && (
            <path
              d={arc(c, c, r, Math.min(startAngle, angle), Math.max(startAngle, angle))}
              stroke={color}
              strokeWidth="3"
              fill="none"
              strokeLinecap="round"
            />
          )}
          <circle cx={c} cy={c} r={r - 5} fill="url(#knob-body)" stroke="#0A0A0B" strokeWidth="1" />
          <line x1={ix} y1={iy} x2={px} y2={py} stroke={atRest ? '#BDBDC4' : '#FFFFFF'} strokeWidth="2" strokeLinecap="round" />
          <defs>
            <radialGradient id="knob-body" cx="40%" cy="30%" r="75%">
              <stop offset="0%" stopColor="#4A4A52" />
              <stop offset="100%" stopColor="#1C1C20" />
            </radialGradient>
          </defs>
        </svg>
      </div>
      <span className="text-[9px] font-semibold uppercase tracking-[0.14em] text-white/45">{label}</span>
    </div>
  )
}

/**
 * Fader con tapa: arrastre relativo (no salta al clicar), doble clic al valor por defecto.
 * `marks` dibuja rayitas en la guía; `center` marca la posición central (pitch, crossfader).
 */
export function Fader({
  value, min, max, step, reset, onChange, orientation = 'vertical', length = 140, color = '#FFFFFF',
  label, marks = 10, centerMark = false, invert = false,
}) {
  const vertical = orientation === 'vertical'
  const handlers = useRelativeDrag({
    value: invert ? max + min - value : value,
    min,
    max,
    step,
    onChange: (v) => onChange(invert ? max + min - v : v),
    pixels: length - 22,
    axis: vertical ? 'y' : 'x',
  })
  const pos = clamp((value - min) / (max - min), 0, 1)
  const shown = invert ? 1 - pos : pos
  const cap = 22
  const travel = length - cap
  const offset = cap / 2 + shown * travel
  return (
    <div
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-orientation={orientation}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      title={`${label} · doble clic: reset · Shift: fino`}
      className={`relative shrink-0 touch-none select-none outline-none focus-visible:ring-1 focus-visible:ring-white/30 ${vertical ? 'w-9 cursor-ns-resize' : 'h-9 cursor-ew-resize'}`}
      style={vertical ? { height: length } : { width: length }}
      onDoubleClick={() => onChange(reset)}
      onKeyDown={keyStep({ value, min, max, step, onChange, reset })}
      {...handlers}
    >
      {/* Rayitas */}
      {Array.from({ length: marks + 1 }, (_, i) => {
        const at = cap / 2 + (i / marks) * travel
        const major = centerMark && i === marks / 2
        return vertical ? (
          <span key={i} className={`absolute left-0 h-px ${major ? 'w-full bg-white/40' : 'w-1.5 bg-white/15'}`} style={{ bottom: at }} />
        ) : (
          <span key={i} className={`absolute top-0 w-px ${major ? 'h-full bg-white/40' : 'h-1.5 bg-white/15'}`} style={{ left: at }} />
        )
      })}
      {/* Guía */}
      <span
        className={`absolute rounded-full bg-black shadow-[inset_0_1px_2px_rgba(0,0,0,0.9)] ring-1 ring-white/5 ${vertical ? 'left-1/2 w-1 -translate-x-1/2' : 'top-1/2 h-1 -translate-y-1/2'}`}
        style={vertical ? { top: cap / 2, bottom: cap / 2 } : { left: cap / 2, right: cap / 2 }}
      />
      {/* Tapa */}
      <span
        className={`absolute flex items-center justify-center rounded-[2px] border border-black/70 bg-gradient-to-b from-[#5A5A62] via-[#36363C] to-[#26262B] shadow-[0_2px_4px_rgba(0,0,0,0.7)] ${vertical ? 'left-1/2 h-[22px] w-8 -translate-x-1/2 translate-y-1/2' : 'top-1/2 h-8 w-[22px] -translate-x-1/2 -translate-y-1/2'}`}
        style={vertical ? { bottom: offset } : { left: offset }}
      >
        <span className={vertical ? 'h-0.5 w-full' : 'h-full w-0.5'} style={{ backgroundColor: color }} />
      </span>
    </div>
  )
}

const VU_SEGMENTS = 18
const VU_FLOOR_DB = -42

/** Vúmetro vertical por segmentos (verde → ámbar → rojo) con retención de pico. */
export function VuMeter({ getLevel, active, height = 140 }) {
  const ref = useRef(null)
  useEffect(() => {
    const canvas = ref.current
    if (!canvas || !active) return undefined
    let frame = 0
    let shown = 0
    let hold = 0
    let holdTime = 0
    const tick = (ts) => {
      frame = requestAnimationFrame(tick)
      const dpr = window.devicePixelRatio || 1
      const w = Math.round(canvas.clientWidth * dpr)
      const h = Math.round(canvas.clientHeight * dpr)
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w
        canvas.height = h
      }
      const peak = getLevel()
      const db = peak > 0 ? 20 * Math.log10(peak) : -Infinity
      const target = clamp((db - VU_FLOOR_DB) / -VU_FLOOR_DB, 0, 1)
      shown = target > shown ? target : Math.max(target, shown - 0.025)
      if (shown >= hold || ts - holdTime > 900) {
        hold = shown
        holdTime = ts
      }
      const ctx = canvas.getContext('2d')
      ctx.clearRect(0, 0, w, h)
      const gap = Math.max(1, Math.round(dpr))
      const seg = (h - gap * (VU_SEGMENTS - 1)) / VU_SEGMENTS
      const lit = Math.round(shown * VU_SEGMENTS)
      const holdSeg = Math.round(hold * VU_SEGMENTS) - 1
      for (let i = 0; i < VU_SEGMENTS; i++) {
        const y = h - (i + 1) * seg - i * gap
        const ratio = i / VU_SEGMENTS
        const base = ratio > 0.88 ? '255,59,48' : ratio > 0.7 ? '255,190,40' : '64,220,110'
        const on = i < lit || (i === holdSeg && holdSeg > 0)
        ctx.fillStyle = `rgba(${base},${on ? 1 : 0.1})`
        ctx.fillRect(0, y, w, seg)
      }
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [getLevel, active])
  return <canvas ref={ref} className="block w-1.5 shrink-0" style={{ height }} />
}
