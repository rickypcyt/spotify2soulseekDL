// Motor de audio del mixer: un AudioContext compartido por los dos decks.
// Cada deck: <audio> → EQ (graves, medios, agudos) → volumen → crossfader → master.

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
  const volume = ctx.createGain()
  const xfade = ctx.createGain()
  source.connect(low).connect(mid).connect(high).connect(volume).connect(xfade).connect(out)
  return { ctx, source, low, mid, high, volume, xfade }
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
 * Ondas de una pista decodificada: por cada 1/150 s, el pico de toda la señal (amp)
 * y el de los graves (low, pasa-bajos de dos polos a ~180 Hz), normalizados a 0..1.
 */
export function computePeaks(buffer, perSecond = PEAKS_PER_SECOND) {
  const rate = buffer.sampleRate
  const length = buffer.length
  const count = Math.max(1, Math.ceil((length / rate) * perSecond))
  const amp = new Float32Array(count)
  const low = new Float32Array(count)
  const left = buffer.getChannelData(0)
  const right = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : null
  const alpha = 1 - Math.exp((-2 * Math.PI * 180) / rate)
  const block = rate / perSecond
  let lp1 = 0
  let lp2 = 0
  let bucket = 0
  let nextEdge = block
  let maxAmp = 0
  for (let i = 0; i < length; i++) {
    if (i >= nextEdge) {
      if (bucket < count - 1) bucket++
      nextEdge += block
    }
    const x = right ? (left[i] + right[i]) * 0.5 : left[i]
    lp1 += alpha * (x - lp1)
    lp2 += alpha * (lp1 - lp2)
    const a = x < 0 ? -x : x
    const l = lp2 < 0 ? -lp2 : lp2
    if (a > amp[bucket]) amp[bucket] = a
    if (l > low[bucket]) low[bucket] = l
    if (a > maxAmp) maxAmp = a
  }
  const scale = maxAmp > 0 ? 1 / maxAmp : 1
  for (let i = 0; i < count; i++) {
    amp[i] *= scale
    low[i] = Math.min(1, low[i] * scale * 1.4)
  }
  return { amp, low, perSecond, duration: length / rate }
}
