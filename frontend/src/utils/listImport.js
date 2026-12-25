// Importar una playlist sin la API de Spotify: texto pegado («Artista - Canción» por
// línea) o un CSV/TSV exportado (Exportify, TuneMyMusic, Soundiiz, Excel…).

const IMPORT_PREFIX = 'import:'

/** Las listas importadas no tienen enlace de origen: su pestaña usa un id propio. */
export const createImportUrl = () => `${IMPORT_PREFIX}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
export const isImportUrl = (url) => String(url || '').startsWith(IMPORT_PREFIX)

const COLUMNS = {
  title: ['track name', 'track title', 'song name', 'song title', 'title', 'track', 'song', 'name', 'titulo', 'cancion', 'nombre de la cancion', 'nombre', 'tema', 'pista'],
  artists: ['artist name s', 'artist names', 'artist name', 'artists', 'artist', 'artistas', 'artista', 'nombre del artista'],
  album: ['album name', 'album title', 'album', 'nombre del album'],
  duration: ['track duration ms', 'duration ms', 'duration', 'length', 'time', 'duracion', 'duracion ms'],
  spotify: ['spotify url', 'track uri', 'track url', 'spotify uri', 'spotify id', 'spotify track id', 'uri', 'url'],
  cover: ['cover url', 'album image url'],
}

const normalizeHeader = (value) => String(value || '')
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .toLowerCase()
  .replace(/[^a-z0-9]+/g, ' ')
  .trim()

/** CSV con comillas: admite separadores, comillas dobles y saltos de línea dentro de un campo. */
function parseDelimited(text, delimiter) {
  const rows = []
  let row = []
  let field = ''
  let quoted = false
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i]
    if (quoted) {
      if (char !== '"') field += char
      else if (text[i + 1] === '"') { field += '"'; i += 1 }
      else quoted = false
    } else if (char === '"' && field === '') {
      quoted = true
    } else if (char === delimiter) {
      row.push(field)
      field = ''
    } else if (char === '\n') {
      row.push(field)
      rows.push(row)
      row = []
      field = ''
    } else {
      field += char
    }
  }
  row.push(field)
  rows.push(row)
  return rows.filter((cells) => cells.some((cell) => cell.trim()))
}

function findColumns(header) {
  const names = header.map(normalizeHeader)
  return Object.fromEntries(Object.entries(COLUMNS).map(([key, aliases]) => {
    const alias = aliases.find((name) => names.includes(name))
    return [key, alias ? names.indexOf(alias) : -1]
  }))
}

function parseDuration(value, header) {
  const text = String(value || '').trim()
  if (/^\d+(:\d{1,2}){1,2}$/.test(text)) {
    return String(text.split(':').reduce((total, part) => total * 60 + Number(part), 0) * 1000)
  }
  const number = Number(text)
  if (!text || !Number.isFinite(number) || number <= 0) return ''
  // Sin «ms» en la cabecera puede venir en segundos: ninguna canción dura 10 000 s.
  const isMs = /\bms\b/.test(normalizeHeader(header)) || number >= 10000
  return String(Math.round(isMs ? number : number * 1000))
}

function spotifyTrackUrl(value) {
  const text = String(value || '').trim()
  const id = text.match(/track[/:]([A-Za-z0-9]{22})/)?.[1] || text.match(/^[A-Za-z0-9]{22}$/)?.[0]
  return id ? `https://open.spotify.com/track/${id}` : ''
}

function makeTrack({ title, artists = '', album = '', duration = '', spotifyUrl = '', cover = '' }) {
  return {
    track_name: title,
    artists,
    album,
    duration_ms: duration,
    spotify_url: spotifyUrl,
    spotify_preview: '',
    search_query: `${artists.replace(/,/g, ' ')} ${title}`.replace(/\s+/g, ' ').trim(),
    cover_url: cover,
  }
}

function parseTable(text) {
  const firstLine = text.split('\n', 1)[0]
  for (const delimiter of [',', ';', '\t']) {
    if (!firstLine.includes(delimiter)) continue
    const [header, ...rows] = parseDelimited(text, delimiter)
    const columns = findColumns(header)
    if (columns.title < 0 || columns.artists < 0) continue
    const cell = (row, key) => (columns[key] < 0 ? '' : String(row[columns[key]] || '').trim())
    let skipped = 0
    const tracks = []
    rows.forEach((row) => {
      const title = cell(row, 'title')
      if (!title) { skipped += 1; return }
      const cover = cell(row, 'cover')
      tracks.push(makeTrack({
        title,
        // Exportify separa artistas con «;» o con «,» (y escapa las comas del nombre: «Tyler\, The Creator»).
        artists: cell(row, 'artists').replace(/\\,/g, ',').split(';').map((name) => name.trim()).filter(Boolean).join(', '),
        album: cell(row, 'album'),
        duration: parseDuration(cell(row, 'duration'), header[columns.duration]),
        spotifyUrl: spotifyTrackUrl(cell(row, 'spotify')),
        cover: /^https:\/\//i.test(cover) ? cover : '',
      }))
    })
    return { tracks, skipped }
  }
  return null
}

const DASH = /\s+[-–—]\s+/

function parseLines(text) {
  let skipped = 0
  const tracks = []
  text.split('\n').forEach((raw) => {
    // «1. », «01) »: numeración de listas copiadas.
    let line = raw.replace(/\t+/g, ' - ').replace(/^\s*\d{1,4}[.)]\s+/, '').trim()
    if (!line) return
    if (/^(https?:\/\/|spotify:)\S+$/i.test(line)) { skipped += 1; return }
    // «01 - Artista - Canción»
    if (line.split(DASH).length > 2) line = line.replace(/^\d{1,4}\s+[-–—]\s+/, '')
    const separator = line.match(DASH)
    tracks.push(separator
      ? makeTrack({ artists: line.slice(0, separator.index).trim(), title: line.slice(separator.index + separator[0].length).trim() })
      : makeTrack({ title: line }))
  })
  return { tracks, skipped }
}

/**
 * Convierte el texto en canciones con el mismo formato que las de Spotify.
 * Devuelve { tracks, skipped, duplicates }; skipped son filas sin título y enlaces sueltos.
 */
export function parseTrackList(source) {
  const text = String(source || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim()
  if (!text) return { tracks: [], skipped: 0, duplicates: 0 }
  const { tracks, skipped } = parseTable(text) || parseLines(text)
  // La caché de búsquedas se asocia por consulta: dos pistas iguales se pisarían.
  const seen = new Set()
  const unique = tracks.filter((track) => {
    const key = track.search_query.toLowerCase()
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
  return { tracks: unique, skipped, duplicates: tracks.length - unique.length }
}

/** Lee el archivo en UTF-8/UTF-16; Excel en Windows suele guardar en Windows-1252. */
export async function readListFile(file) {
  const bytes = new Uint8Array(await file.arrayBuffer())
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes)
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes)
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder('windows-1252').decode(bytes)
  }
}
