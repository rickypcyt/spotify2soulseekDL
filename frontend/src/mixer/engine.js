// Motor de audio del mixer: un AudioContext compartido por los dos decks.
// Cada deck: <audio> → EQ (graves, medios, agudos) → filtro → volumen → crossfader → master.
// Un analizador lee el nivel del canal (post-fader) para el vúmetro.

let context = null
let master = null

export function mixerContext() {
  if (!context) {
    const Ctx = window.AudioContext || window.webkitAudioContext
    context = new Ctx()
    master = context.createGain()
    master.connect(context.destination)
  }
  return { context, master }
}

/** Crea la cadena de un deck para su <audio>. Solo una vez por elemento. */
export function createDeckChain(audio) {
  const { context: ctx, master: out } = mixerContext()
  const source = ctx.createMediaElementSource(audio)
  const low = ctx.createBiquadFilter()
  low.type = 'lowshelf'
  low.frequency.value = 250
  const mid = ctx.createBiquadFilter()
  mid.type = 'peaking'
  mid.frequency.value = 1000
  mid.Q.value = 0.7
  const high = ctx.createBiquadFilter()
  high.type = 'highshelf'
  high.frequency.value = 4000
  const filter = ctx.createBiquadFilter()
  filter.type = 'lowpass'
  filter.frequency.value = FILTER_OPEN
  filter.Q.value = 0.0001
  const volume = ctx.createGain()
  const xfade = ctx.createGain()
  const analyser = ctx.createAnalyser()
  analyser.fftSize = 1024
  analyser.smoothingTimeConstant = 0
  source.connect(low).connect(mid).connect(high).connect(filter).connect(volume).connect(xfade).connect(out)
  volume.connect(analyser)
  return { ctx, source, low, mid, high, filter, volume, xfade, analyser }
}

const FILTER_OPEN = 22000

/**
 * Filtro de un solo mando: 0 = abierto, negativo = pasa-bajos (cierra hacia 120 Hz),
 * positivo = pasa-altos (sube hasta 6 kHz). Barrido exponencial, con algo de resonancia.
 */
export function applyFilter(chain, value) {
  const { filter, ctx } = chain
  const amount = Math.min(1, Math.max(-1, value))
  if (Math.abs(amount) < 0.02) {
    filter.type = 'lowpass'
    smoothSet(filter.frequency, FILTER_OPEN, ctx)
    smoothSet(filter.Q, 0.0001, ctx)
    return
  }
  const t = Math.abs(amount)
  if (amount < 0) {
    filter.type = 'lowpass'
    smoothSet(filter.frequency, 20000 * Math.pow(120 / 20000, t), ctx)
  } else {
    filter.type = 'highpass'
    smoothSet(filter.frequency, 20 * Math.pow(6000 / 20, t), ctx)
  }
  smoothSet(filter.Q, 0.7 + t * 3, ctx)
}

/** Nivel de pico (0..1) de lo que suena en el analizador. */
export function readLevel(analyser, buffer) {
  analyser.getFloatTimeDomainData(buffer)
  let peak = 0
  for (let i = 0; i < buffer.length; i++) {
    const v = buffer[i] < 0 ? -buffer[i] : buffer[i]
    if (v > peak) peak = v
  }
  return peak
}

/** Cambio suave de un parámetro (sin clics). */
export function smoothSet(param, value, ctx) {
  param.setTargetAtTime(value, ctx.currentTime, 0.015)
}

/** Crossfader de potencia constante: x en [-1, 1] → [ganancia A, ganancia B]. */
export function crossfadeGains(x) {
  const t = (Math.min(1, Math.max(-1, x)) + 1) / 2
  return [Math.cos(t * Math.PI / 2), Math.sin(t * Math.PI / 2)]
}

export const PEAKS_PER_SECOND = 150

/**
 * Ondas de una pista decodificada: por cada 1/150 s, el pico de la señal completa (amp)
 * y el de tres bandas (low < ~200 Hz, mid 200 Hz–2.5 kHz, high > 2.5 kHz), normalizados a 0..1.
 * Las bandas sirven para colorear la onda por espectro.
 */
export function computePeaks(buffer, perSecond = PEAKS_PER_SECOND) {
  const rate = buffer.sampleRate
  const length = buffer.length
  const count = Math.max(1, Math.ceil((length / rate) * perSecond))
  const amp = new Float32Array(count)
  const low = new Float32Array(count)
  const mid = new Float32Array(count)
  const high = new Float32Array(count)
  const left = buffer.getChannelData(0)
  const right = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : null
  const aLow = 1 - Math.exp((-2 * Math.PI * 200) / rate)
  const aHigh = 1 - Math.exp((-2 * Math.PI * 2500) / rate)
  const block = rate / perSecond
  let l1 = 0
  let l2 = 0
  let h1 = 0
  let h2 = 0
  let bucket = 0
  let nextEdge = block
  let maxAmp = 0
  for (let i = 0; i < length; i++) {
    if (i >= nextEdge) {
      if (bucket < count - 1) bucket++
      nextEdge += block
    }
    const x = right ? (left[i] + right[i]) * 0.5 : left[i]
    l1 += aLow * (x - l1)
    l2 += aLow * (l1 - l2)
    h1 += aHigh * (x - h1)
    h2 += aHigh * (h1 - h2)
    const a = x < 0 ? -x : x
    const lo = l2 < 0 ? -l2 : l2
    const m = h2 - l2
    const mi = m < 0 ? -m : m
    const h = x - h2
    const hi = h < 0 ? -h : h
    if (a > amp[bucket]) amp[bucket] = a
    if (lo > low[bucket]) low[bucket] = lo
    if (mi > mid[bucket]) mid[bucket] = mi
    if (hi > high[bucket]) high[bucket] = hi
    if (a > maxAmp) maxAmp = a
  }
  const scale = maxAmp > 0 ? 1 / maxAmp : 1
  for (let i = 0; i < count; i++) {
    amp[i] *= scale
    low[i] = Math.min(1, low[i] * scale * 1.3)
    mid[i] = Math.min(1, mid[i] * scale * 1.4)
    high[i] = Math.min(1, high[i] * scale * 2.2)
  }
  return { amp, low, mid, high, perSecond, duration: length / rate }
}
