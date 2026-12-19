const LOSSLESS = ['flac', 'wav', 'alac', 'aiff', 'ape']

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

/** Menor = empieza antes: hueco libre (0), cola conocida (1 + tamaño), sin datos (en medio). */
function waitRank(result) {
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
export function sourceAvailability(result, presence) {
  if (presence === 'Offline') return { tone: 'off', label: 'desconectado', title: 'El usuario no está conectado: no empezará' }
  if (result.freeSlot === true) {
    return { tone: 'free', label: 'libre', title: 'Tiene un hueco de subida libre: empieza al momento' }
  }
  if (Number.isInteger(result.queueLength) && result.queueLength > 0) {
    return { tone: 'queue', label: `cola ${result.queueLength}`, title: `Sin hueco libre: hay ${result.queueLength} en su cola antes que tú` }
  }
  if (result.freeSlot === false) return { tone: 'queue', label: 'ocupado', title: 'Sin hueco libre: tendrás que esperar turno' }
  return null
}

/**
 * Fuente que se bajaría antes: usuario no desconectado, hueco libre o cola más corta,
 * y después la transferencia más rápida. Respeta el formato preferido si hay alguno.
 */
export function pickFastest(results, presences = {}, formatPref = 'any') {
  if (!Array.isArray(results) || results.length === 0) return null
  let candidates = results.filter((result) => presences[result.username] !== 'Offline')
  if (formatPref && formatPref !== 'any' && candidates.some((result) => extOf(result) === formatPref)) {
    candidates = candidates.filter((result) => extOf(result) === formatPref)
  }
  const presenceRank = (result) => (presences[result.username] === 'Online' ? 0 : presences[result.username] === 'Away' ? 2 : 1)
  return [...candidates].sort((a, b) =>
    waitRank(a) - waitRank(b) ||
    presenceRank(a) - presenceRank(b) ||
    transferSeconds(a) - transferSeconds(b),
  )[0] || null
}

function preferenceComparator(results, mode = 'quality') {
  const bitrate = (result) => Number(result.bitrate) || 0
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

export function rankResults(results, query = '', mode = 'quality', formatPref = 'any', allowedFormats = null) {
  if (!Array.isArray(results)) return []

  const normalizedFormats = Array.isArray(allowedFormats)
    ? new Set(allowedFormats.map((format) => String(format).toLowerCase()))
    : null
  const formatResults = normalizedFormats && normalizedFormats.size > 0
    ? results.filter((result) => normalizedFormats.has(extOf(result)))
    : results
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

/** La de más calidad (sin pérdida, bitrate…) entre usuarios no desconectados, sea cual sea el modo de orden. */
export function pickBestQuality(results, presences = {}, formatPref = 'any', allowedFormats = null) {
  if (!Array.isArray(results) || results.length === 0) return null
  const online = results.filter((result) => presences[result.username] !== 'Offline')
  return rankResults(online.length ? online : results, '', 'quality', formatPref, allowedFormats)[0] || null
}
