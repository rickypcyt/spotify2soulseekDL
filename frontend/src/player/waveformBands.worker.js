// Análisis de la onda del reproductor, fuera del hilo principal.
// Entrada: { channels: [Float32Array, Float32Array?], sampleRate }.
// Salida: { h, low, mid, high: Float32Array (0..1), perSecond, duration }.
// Si cambias el análisis, sube WAVEFORM_VERSION en PlayerWaveform.jsx (invalida las guardadas).
//
// - 20 tramos por segundo: de sobra para el ancho de la pantalla.
// - Altura: RMS de cada tramo en dBFS, en una escala fija (no relativa a la canción).
//   El RMS separa break y drop aunque el máster esté limitado y todos los picos toquen 0 dB.
// - Color: energía por banda con FFT (ventana Hann, 2048 puntos), en dB y con una
//   calibración fija por banda: un tema con poco bajo se ve menos rojo que uno con mucho.

const PER_SECOND = 20
const FFT_SIZE = 2048
const LOW_HZ = 200
const MID_HZ = 2500
const TOP_HZ = 16000

// Rango en dBFS que va de 0 a 1 en cada banda. Calibrado para música masterizada:
// los agudos tienen menos energía que los graves, por eso su rango está más abajo.
const LOW_RANGE = [-42, -10]
const MID_RANGE = [-46, -14]
const HIGH_RANGE = [-56, -24]
const HEIGHT_RANGE = [-34, -4]

function scale(db, [floor, ceil]) {
  return Math.min(1, Math.max(0, (db - floor) / (ceil - floor)))
}

function toDb(power) {
  return 10 * Math.log10(power + 1e-12)
}

function makeFft(size) {
  const levels = Math.log2(size)
  const rev = new Uint32Array(size)
  for (let i = 0; i < size; i++) {
    let r = 0
    for (let b = 0; b < levels; b++) r |= ((i >> b) & 1) << (levels - 1 - b)
    rev[i] = r
  }
  const cos = new Float32Array(size / 2)
  const sin = new Float32Array(size / 2)
  for (let i = 0; i < size / 2; i++) {
    cos[i] = Math.cos((2 * Math.PI * i) / size)
    sin[i] = -Math.sin((2 * Math.PI * i) / size)
  }
  // FFT iterativa radix-2, en sitio sobre re/im.
  return (re, im) => {
    for (let i = 0; i < size; i++) {
      const j = rev[i]
      if (j > i) {
        let t = re[i]; re[i] = re[j]; re[j] = t
        t = im[i]; im[i] = im[j]; im[j] = t
      }
    }
    for (let len = 2; len <= size; len <<= 1) {
      const half = len >> 1
      const stride = size / len
      for (let i = 0; i < size; i += len) {
        for (let k = 0; k < half; k++) {
          const wr = cos[k * stride]
          const wi = sin[k * stride]
          const a = i + k
          const b = a + half
          const xr = re[b] * wr - im[b] * wi
          const xi = re[b] * wi + im[b] * wr
          re[b] = re[a] - xr
          im[b] = im[a] - xi
          re[a] += xr
          im[a] += xi
        }
      }
    }
  }
}

function analyze(samples, sampleRate) {
  const length = samples.length
  const hop = sampleRate / PER_SECOND
  const count = Math.max(1, Math.ceil(length / hop))
  const h = new Float32Array(count)
  const low = new Float32Array(count)
  const mid = new Float32Array(count)
  const high = new Float32Array(count)

  const fft = makeFft(FFT_SIZE)
  const window = new Float32Array(FFT_SIZE)
  let windowPower = 0
  for (let i = 0; i < FFT_SIZE; i++) {
    window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (FFT_SIZE - 1))
    windowPower += window[i] * window[i]
  }
  const re = new Float32Array(FFT_SIZE)
  const im = new Float32Array(FFT_SIZE)
  const binHz = sampleRate / FFT_SIZE
  const lowBin = Math.max(1, Math.round(LOW_HZ / binHz))
  const midBin = Math.round(MID_HZ / binHz)
  const topBin = Math.min(FFT_SIZE / 2, Math.round(TOP_HZ / binHz))
  // Parseval con ventana: potencia media de la señal en la banda.
  const norm = 2 / (FFT_SIZE * windowPower)

  for (let f = 0; f < count; f++) {
    const start = Math.floor(f * hop)
    const end = Math.min(length, Math.floor((f + 1) * hop))

    // Altura: RMS del tramo
    let sum = 0
    for (let i = start; i < end; i++) sum += samples[i] * samples[i]
    h[f] = scale(toDb(end > start ? sum / (end - start) : 0), HEIGHT_RANGE)

    // Bandas: FFT centrada en el tramo
    const center = Math.floor((start + end) / 2)
    const from = center - FFT_SIZE / 2
    for (let i = 0; i < FFT_SIZE; i++) {
      const j = from + i
      re[i] = j >= 0 && j < length ? samples[j] * window[i] : 0
      im[i] = 0
    }
    fft(re, im)
    let pl = 0, pm = 0, ph = 0
    for (let k = 1; k < topBin; k++) {
      const p = re[k] * re[k] + im[k] * im[k]
      if (k < lowBin) pl += p
      else if (k < midBin) pm += p
      else ph += p
    }
    low[f] = scale(toDb(pl * norm), LOW_RANGE)
    mid[f] = scale(toDb(pm * norm), MID_RANGE)
    high[f] = scale(toDb(ph * norm), HIGH_RANGE)
  }
  return { h, low, mid, high, perSecond: PER_SECOND, duration: length / sampleRate }
}

self.onmessage = (event) => {
  const { id, channels, sampleRate } = event.data
  try {
    // Mezcla a mono sobre el primer canal (es una copia, se puede pisar).
    const samples = channels[0]
    if (channels[1]) {
      const right = channels[1]
      for (let i = 0; i < samples.length; i++) samples[i] = (samples[i] + right[i]) * 0.5
    }
    const result = analyze(samples, sampleRate)
    self.postMessage(
      { id, result },
      [result.h.buffer, result.low.buffer, result.mid.buffer, result.high.buffer],
    )
  } catch (err) {
    self.postMessage({ id, error: String(err?.message || err) })
  }
}
