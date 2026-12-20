/**
 * Columnas de la tabla de la biblioteca (al estilo rekordbox): qué dato muestra
 * cada una, su ancho por defecto y cómo se ordena. El ancho y las visibles se
 * guardan en localStorage; el orden de filas lo aplica LibraryPanel con sortFiles().
 */

const COLUMNS_KEY = 'soulseek.library.columns'
const SORT_KEY = 'soulseek.library.sort'

export function trackTitle(file, metadata = {}) {
  return metadata.trackName?.trim() || file.title?.trim() || file.name.replace(/\.[^.]+$/, '')
}

export function trackArtist(file, metadata = {}) {
  return metadata.artists?.trim() || file.artist?.trim() || ''
}

const extensionOf = (file) => (file.name.split('.').pop() || '').toUpperCase()

function formatKhz(hz) {
  if (!hz) return ''
  const khz = hz / 1000
  return Number.isInteger(khz) ? String(khz) : khz.toFixed(1)
}

function formatBpm(bpm) {
  const value = Number(bpm)
  if (!value) return ''
  return value.toFixed(2)
}

export function formatAdded(seconds) {
  if (!seconds) return ''
  const date = new Date(seconds * 1000)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric' })
}

function formatSizeShort(bytes) {
  const value = Number(bytes) || 0
  if (!value) return ''
  if (value >= 1024 ** 3) return `${(value / 1024 ** 3).toFixed(2)} GB`
  return `${(value / 1024 ** 2).toFixed(1)} MB`
}

/**
 * Tono para ordenar: en Camelot (1A…12B) o notación musical (Am, F#m, Db…).
 * Se ordena por la rueda Camelot, así las compatibles quedan juntas.
 */
const MUSICAL_TO_CAMELOT = {
  'G#m': '1A', Abm: '1A', B: '1B', Cb: '1B',
  'D#m': '2A', Ebm: '2A', 'F#': '2B', Gb: '2B',
  'A#m': '3A', Bbm: '3A', 'C#': '3B', Db: '3B',
  Fm: '4A', 'G#': '4B', Ab: '4B',
  Cm: '5A', 'D#': '5B', Eb: '5B',
  Gm: '6A', 'A#': '6B', Bb: '6B',
  Dm: '7A', F: '7B',
  Am: '8A', C: '8B',
  Em: '9A', G: '9B',
  Bm: '10A', D: '10B',
  'F#m': '11A', Gbm: '11A', A: '11B',
  'C#m': '12A', Dbm: '12A', E: '12B',
}

export function camelotOf(key) {
  const text = String(key || '').trim()
  if (!text) return ''
  const camelot = text.match(/^0?(\d{1,2})\s*([AaBb])$/)
  if (camelot) return `${Number(camelot[1])}${camelot[2].toUpperCase()}`
  const musical = text
    .replace(/\s*(min(or)?)$/i, 'm')
    .replace(/\s*(maj(or)?)$/i, '')
    .replace(/♯/g, '#')
    .replace(/♭/g, 'b')
  const normalized = musical.charAt(0).toUpperCase() + musical.slice(1)
  return MUSICAL_TO_CAMELOT[normalized] || ''
}

function keySortValue(key) {
  const camelot = camelotOf(key)
  if (!camelot) return key ? 1000 : null
  return Number(camelot.slice(0, -1)) * 2 + (camelot.endsWith('B') ? 1 : 0)
}

/**
 * id, cabecera, ancho por defecto (px), visible por defecto, alineación,
 * valor para ordenar y texto a mostrar. «title», «artist» y «playlist» los
 * pinta LibraryTrackList con su propio contenido.
 */
export const LIBRARY_COLUMNS = [
  { id: 'art', label: 'Portada', short: '', width: 40, min: 34, visible: true, sortable: false, fixed: true },
  { id: 'title', label: 'Título', width: 280, visible: true, sort: (f, m) => trackTitle(f, m) },
  { id: 'artist', label: 'Artista', width: 180, visible: true, sort: (f, m) => trackArtist(f, m) },
  { id: 'album', label: 'Álbum', width: 160, visible: true, text: (f) => f.album || '' },
  { id: 'genre', label: 'Género', width: 110, visible: true, text: (f) => f.genre || '' },
  { id: 'bpm', label: 'BPM', width: 64, visible: true, align: 'right', mono: true, sort: (f) => Number(f.bpm) || null, text: (f) => formatBpm(f.bpm) },
  { id: 'key', label: 'Tono', width: 56, visible: true, mono: true, sort: (f) => keySortValue(f.key), text: (f) => f.key || '' },
  { id: 'duration', label: 'Tiempo', width: 64, visible: true, align: 'right', mono: true, sort: (f) => Number(f.duration) || null },
  { id: 'year', label: 'Año', width: 56, visible: true, mono: true, text: (f) => f.year || '' },
  { id: 'label', label: 'Sello', width: 130, visible: true, text: (f) => f.label || '' },
  { id: 'remixer', label: 'Remixer', width: 130, visible: false, text: (f) => f.remixer || '' },
  { id: 'composer', label: 'Compositor', width: 130, visible: false, text: (f) => f.composer || '' },
  { id: 'album_artist', label: 'Artista del álbum', width: 140, visible: false, text: (f) => f.album_artist || '' },
  { id: 'comment', label: 'Comentarios', width: 200, visible: true, text: (f) => f.comment || '' },
  { id: 'playlist', label: 'Playlist', width: 140, visible: true },
  { id: 'format', label: 'Formato', width: 70, visible: true, sort: extensionOf },
  { id: 'bitrate', label: 'kbps', width: 56, visible: true, align: 'right', mono: true, sort: (f) => Number(f.bitrate) || null, text: (f) => (f.bitrate ? String(Math.round(f.bitrate / 1000)) : '') },
  { id: 'size', label: 'Tamaño', width: 80, visible: true, align: 'right', mono: true, sort: (f) => Number(f.size) || null, text: (f) => formatSizeShort(f.size) },
  { id: 'sample_rate', label: 'kHz', width: 56, visible: false, align: 'right', mono: true, sort: (f) => Number(f.sample_rate) || null, text: (f) => formatKhz(f.sample_rate) },
  { id: 'bits', label: 'Bits', width: 48, visible: false, align: 'right', mono: true, sort: (f) => Number(f.bits_per_sample) || null, text: (f) => (f.bits_per_sample ? String(f.bits_per_sample) : '') },
  { id: 'isrc', label: 'ISRC', width: 120, visible: false, mono: true, text: (f) => f.isrc || '' },
  { id: 'added', label: 'Añadida', width: 92, visible: true, mono: true, sort: (f) => Number(f.created) || null, text: (f) => formatAdded(f.created) },
]

export const COLUMN_BY_ID = Object.fromEntries(LIBRARY_COLUMNS.map((column) => [column.id, column]))
export const MIN_COLUMN_WIDTH = 36

/** Tamaños de fila de la tabla: alto (px), tamaño de letra y de portada. */
export const ROW_DENSITIES = {
  compact: { label: 'Compacto', row: 28, font: 12, cover: 20 },
  normal: { label: 'Normal', row: 36, font: 13, cover: 26 },
  large: { label: 'Grande', row: 48, font: 14, cover: 38 },
  xlarge: { label: 'Enorme', row: 64, font: 15, cover: 54 },
}
export const DEFAULT_DENSITY = 'normal'

/** { widths: {id: px}, hidden: [id], shown: [id], order: [id], density } — solo lo que difiere del defecto. */
export function readColumnPrefs() {
  try {
    const raw = JSON.parse(window.localStorage.getItem(COLUMNS_KEY) || 'null')
    if (raw && typeof raw === 'object') {
      return {
        widths: raw.widths && typeof raw.widths === 'object' ? raw.widths : {},
        hidden: Array.isArray(raw.hidden) ? raw.hidden : [],
        shown: Array.isArray(raw.shown) ? raw.shown : [],
        order: Array.isArray(raw.order) ? raw.order.filter((id) => COLUMN_BY_ID[id]) : [],
        density: ROW_DENSITIES[raw.density] ? raw.density : DEFAULT_DENSITY,
      }
    }
  } catch {
    // preferencias corruptas: se ignoran
  }
  return { widths: {}, hidden: [], shown: [], order: [], density: DEFAULT_DENSITY }
}

/**
 * Aplica el orden guardado: primero las columnas en `order`, luego las que no
 * estén (nuevas) en su posición por defecto.
 */
export function orderColumns(columns, prefs) {
  const order = prefs.order || []
  if (!order.length) return columns
  const rank = new Map(order.map((id, index) => [id, index]))
  const defaultIndex = new Map(LIBRARY_COLUMNS.map((column, index) => [column.id, index]))
  return [...columns].sort((a, b) => {
    const ra = rank.has(a.id) ? rank.get(a.id) : order.length + defaultIndex.get(a.id)
    const rb = rank.has(b.id) ? rank.get(b.id) : order.length + defaultIndex.get(b.id)
    return ra - rb
  })
}

/** Nuevo `order` tras soltar `fromId` antes o después de `toId`. */
export function moveColumn(prefs, fromId, toId, after = false) {
  const ids = orderColumns(LIBRARY_COLUMNS, prefs).map((column) => column.id).filter((id) => id !== fromId)
  const target = ids.indexOf(toId)
  if (target === -1) return prefs.order || []
  ids.splice(after ? target + 1 : target, 0, fromId)
  return ids
}

export function saveColumnPrefs(prefs) {
  try {
    window.localStorage.setItem(COLUMNS_KEY, JSON.stringify(prefs))
  } catch {
    // sin almacenamiento: los anchos duran lo que la sesión
  }
}

export function isColumnVisible(column, prefs) {
  if (prefs.hidden.includes(column.id)) return false
  if (prefs.shown.includes(column.id)) return true
  return column.visible
}

export function columnWidth(column, prefs) {
  if (column.id === 'art') {
    const density = ROW_DENSITIES[prefs.density] || ROW_DENSITIES[DEFAULT_DENSITY]
    return Math.max(column.width, density.cover + 14)
  }
  const saved = Number(prefs.widths[column.id])
  return Number.isFinite(saved) && saved > 0 ? Math.max(column.min || MIN_COLUMN_WIDTH, saved) : column.width
}

/** { id, dir: 'asc' | 'desc' } o null (orden original: el de la carpeta). */
export function readSort() {
  try {
    const raw = JSON.parse(window.localStorage.getItem(SORT_KEY) || 'null')
    if (raw && COLUMN_BY_ID[raw.id] && (raw.dir === 'asc' || raw.dir === 'desc')) return raw
  } catch {
    // ignorar
  }
  return null
}

export function saveSort(sort) {
  try {
    if (sort) window.localStorage.setItem(SORT_KEY, JSON.stringify(sort))
    else window.localStorage.removeItem(SORT_KEY)
  } catch {
    // ignorar
  }
}

/** Siguiente estado al pulsar una cabecera: asc → desc → sin orden. */
export function nextSort(current, id) {
  if (!current || current.id !== id) return { id, dir: 'asc' }
  if (current.dir === 'asc') return { id, dir: 'desc' }
  return null
}

const collator = new Intl.Collator('es', { sensitivity: 'base', numeric: true })

function sortValue(column, file, metadata, playlistOf) {
  if (column.id === 'playlist') return playlistOf ? playlistOf(file.path) : ''
  if (column.sort) return column.sort(file, metadata)
  if (column.text) return column.text(file, metadata)
  return ''
}

/**
 * Ordena por la columna dada. Los vacíos van siempre al final (en ambos
 * sentidos), como en rekordbox; a igualdad se mantiene el orden original.
 */
export function sortFiles(files, sort, metadataByPath, playlistOf) {
  const column = sort && COLUMN_BY_ID[sort.id]
  if (!column || column.sortable === false) return files
  const direction = sort.dir === 'desc' ? -1 : 1
  const keyed = files.map((file, index) => {
    const value = sortValue(column, file, metadataByPath?.[file.path] || {}, playlistOf)
    const empty = value === null || value === undefined || value === ''
    return { file, index, value, empty }
  })
  keyed.sort((a, b) => {
    if (a.empty !== b.empty) return a.empty ? 1 : -1
    if (a.empty) return a.index - b.index
    const result = typeof a.value === 'number' && typeof b.value === 'number'
      ? a.value - b.value
      : collator.compare(String(a.value), String(b.value))
    return result * direction || a.index - b.index
  })
  return keyed.map((entry) => entry.file)
}
