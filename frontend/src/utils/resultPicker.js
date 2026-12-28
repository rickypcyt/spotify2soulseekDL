const LOSSLESS = ['flac', 'wav', 'alac', 'aiff', 'aif', 'ape', 'wv']

function normalizeText(value) {
  return String(value || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

export function extOf(result) {
  const extension = (result.extension || '').toLowerCase().replace(/^\./, '')
  if (extension) return extension
  const match = (result.filename || '').toLowerCase().match(/\.([a-z0-9]+)$/)
  return match ? match[1] : ''
}

/** kbps del archivo: los que declara o, si no los da, los que salen de tamaño y duración. null: no se sabe. */
export function kbpsOf(result) {
  const declared = Number(result.bitrate) || 0
  if (declared > 0) return Math.round(declared / 1000)
  const size = Number(result.size) || 0
  const seconds = Number(result.length) || 0
  return size > 0 && seconds > 0 ? Math.round((size * 8) / seconds / 1000) : null
}

/** ¿Llega al mínimo de kbps? Sin pérdida siempre; con kbps desconocidos, no se puede asegurar: no. */
export function meetsMinBitrate(result, minKbps) {
  return !minKbps || LOSSLESS.includes(extOf(result)) || (kbpsOf(result) || 0) >= minKbps
}

/**
 * Puesto real en la cola de cada usuario, visto al pedirle un archivo: ``{ username: puesto }``.
 * Lo que declara en la búsqueda (``hasFreeUploadSlot``) es una foto del momento y algunos
 * clientes dicen «libre» aunque tengan cola: lo observado manda.
 */
export function observedQueuesFrom(previews = {}) {
  const queues = {}
  Object.entries(previews).forEach(([key, preview]) => {
    const place = preview?.placeInQueue
    if (!Number.isInteger(place) || place <= 0) return
    const username = key.slice(0, key.indexOf('|'))
    if (username && !(queues[username] <= place)) queues[username] = place
  })
  return queues
}

/** Cola efectiva: la observada; si no, la declarada (con «libre» y cola > 0, gana la cola). */
function effectiveQueue(result, observed = {}) {
  const seen = observed[result.username]
  if (Number.isInteger(seen) && seen > 0) return { queue: seen, observed: true }
  if (Number.isInteger(result.queueLength) && result.queueLength > 0) return { queue: result.queueLength, observed: false }
  return null
}

/** Menor = empieza antes: hueco libre (0), cola conocida (1 + tamaño), sin datos (en medio). */
function waitRank(result, observed) {
  const queue = effectiveQueue(result, observed)
  if (queue) return 1 + queue.queue
  if (result.freeSlot === true) return 0
  if (Number.isInteger(result.queueLength)) return 1 + result.queueLength
  return result.freeSlot === false ? 50 : 5
}

/** Segundos estimados de transferencia (sin contar la cola). */
function transferSeconds(result) {
  const speed = Number(result.speed) || 0
  const size = Number(result.size) || 0
  return speed > 0 && size > 0 ? size / speed : Infinity
}

/** Etiqueta de disponibilidad de una fuente. ``presence``: Online · Away · Offline · undefined. */
export function sourceAvailability(result, presence, observed = {}) {
  if (presence === 'Offline') return { tone: 'off', label: 'desconectado', title: 'El usuario no está conectado: no empezará' }
  const queue = effectiveQueue(result, observed)
  if (queue?.observed) {
    const claimed = result.freeSlot === true ? ' (en la búsqueda decía tener hueco libre)' : ''
    return { tone: 'queue', label: `cola ${queue.queue}`, title: `Al pedirle un archivo te puso en el puesto ${queue.queue} de su cola${claimed}` }
  }
  if (queue) {
    return { tone: 'queue', label: `cola ${queue.queue}`, title: `Sin hueco libre: hay ${queue.queue} en su cola antes que tú` }
  }
  if (result.freeSlot === true) {
    return { tone: 'free', label: 'libre', title: 'Dice tener un hueco de subida libre (según la búsqueda): debería empezar al momento' }
  }
  if (result.freeSlot === false) return { tone: 'queue', label: 'ocupado', title: 'Sin hueco libre: tendrás que esperar turno' }
  return null
}

/**
 * Fuente que se bajaría antes: usuario no desconectado, hueco libre o cola más corta,
 * y después la transferencia más rápida. Respeta el formato preferido si hay alguno.
 */
export function pickFastest(results, presences = {}, formatPref = 'any', observed = {}) {
  if (!Array.isArray(results) || results.length === 0) return null
  let candidates = results.filter((result) => presences[result.username] !== 'Offline')
  if (formatPref && formatPref !== 'any' && candidates.some((result) => extOf(result) === formatPref)) {
    candidates = candidates.filter((result) => extOf(result) === formatPref)
  }
  const presenceRank = (result) => (presences[result.username] === 'Online' ? 0 : presences[result.username] === 'Away' ? 2 : 1)
  return [...candidates].sort((a, b) =>
    waitRank(a, observed) - waitRank(b, observed) ||
    presenceRank(a) - presenceRank(b) ||
    transferSeconds(a) - transferSeconds(b),
  )[0] || null
}

function preferenceComparator(results, mode = 'quality') {
  const bitrate = (result) => kbpsOf(result) || 0
  const speed = (result) => Number(result.speed) || 0
  const length = (result) => Number(result.length) || 0
  const size = (result) => Number(result.size) || 0
  const maxSpeed = Math.max(...results.map(speed), 1)
  const maxBitrate = Math.max(...results.map(bitrate), 1)
  const comparators = {
    quality: (a, b) =>
      Number(LOSSLESS.includes(extOf(b))) - Number(LOSSLESS.includes(extOf(a))) ||
      bitrate(b) - bitrate(a) ||
      waitRank(a) - waitRank(b) ||
      size(b) - size(a),
    speed: (a, b) => waitRank(a) - waitRank(b) || speed(b) - speed(a) || bitrate(b) - bitrate(a),
    longest: (a, b) => length(b) - length(a) || bitrate(b) - bitrate(a),
    balanced: (a, b) =>
      bitrate(b) / maxBitrate + speed(b) / maxSpeed + Number(b.freeSlot === true) * 0.5 -
      (bitrate(a) / maxBitrate + speed(a) / maxSpeed + Number(a.freeSlot === true) * 0.5),
  }
  return comparators[mode] || comparators.quality
}

export function rankResults(results, query = '', mode = 'quality', formatPref = 'any', allowedFormats = null, minKbps = 0) {
  if (!Array.isArray(results)) return []

  const normalizedFormats = Array.isArray(allowedFormats)
    ? new Set(allowedFormats.map((format) => String(format).toLowerCase()))
    : null
  const formatResults = results.filter((result) =>
    (!normalizedFormats?.size || normalizedFormats.has(extOf(result))) && meetsMinBitrate(result, minKbps))
  const queryText = normalizeText(query)
  const queryTokens = queryText.split(' ').filter((token) => token.length > 1)
  const unique = new Map()

  formatResults.forEach((result) => {
    const filename = result.filename || result.file || result.name || result.path || ''
    const key = `${normalizeText(filename)}|${Number(result.size) || 0}`
    const previous = unique.get(key)
    // Del mismo archivo en varios usuarios, el que empieza antes y, a igualdad, el más rápido.
    if (!previous || waitRank(result) < waitRank(previous) ||
      (waitRank(result) === waitRank(previous) && (Number(result.speed) || 0) > (Number(previous.speed) || 0))) {
      unique.set(key, result)
    }
  })

  const uniqueResults = [...unique.values()]
  const preferredFormatAvailable = formatPref && formatPref !== 'any' &&
    uniqueResults.some((result) => extOf(result) === formatPref)
  const comparePreference = preferenceComparator(uniqueResults, mode)

  return uniqueResults
    .map((result) => {
      const name = normalizeText(result.filename || result.file || result.name || result.path)
      const matchedTokens = queryTokens.filter((token) => name.includes(token)).length
      const exactPhrase = queryText && name.includes(queryText) ? 1 : 0
      return { result, score: exactPhrase * 100 + matchedTokens * 10 }
    })
    .sort((a, b) => {
      if (preferredFormatAvailable) {
        const formatDifference = Number(extOf(b.result) === formatPref) - Number(extOf(a.result) === formatPref)
        if (formatDifference) return formatDifference
      }
      return comparePreference(a.result, b.result) || b.score - a.score
    })
    .map(({ result }) => result)
}

export function pickBest(results, mode = 'quality', formatPref = 'any', allowedFormats = null) {
  return rankResults(results, '', mode, formatPref, allowedFormats)[0] || null
}

/** Nivel de calidad: 2 sin pérdida, 1 con pérdida a 320 kbps o más, 0 el resto. */
function qualityClass(result) {
  if (LOSSLESS.includes(extOf(result))) return 2
  return (kbpsOf(result) || 0) >= 320 ? 1 : 0
}

/**
 * «Rápida y top»: entre los usuarios no desconectados, los del mejor nivel de calidad
 * disponible (sin pérdida > 320 kbps > resto) y, de ellos, el que se bajaría antes.
 * Respeta los formatos permitidos y el preferido.
 */
export function pickFastTopQuality(results, presences = {}, formatPref = 'any', allowedFormats = null, observed = {}) {
  if (!Array.isArray(results) || results.length === 0) return null
  const online = results.filter((result) => presences[result.username] !== 'Offline')
  const ranked = rankResults(online.length ? online : results, '', 'quality', formatPref, allowedFormats)
  if (ranked.length === 0) return null
  const top = Math.max(...ranked.map(qualityClass))
  return pickFastest(ranked.filter((result) => qualityClass(result) === top), presences, formatPref, observed)
}

/** La de más calidad (sin pérdida, bitrate…) entre usuarios no desconectados, sea cual sea el modo de orden. */
export function pickBestQuality(results, presences = {}, formatPref = 'any', allowedFormats = null) {
  if (!Array.isArray(results) || results.length === 0) return null
  const online = results.filter((result) => presences[result.username] !== 'Offline')
  return rankResults(online.length ? online : results, '', 'quality', formatPref, allowedFormats)[0] || null
}
