// API simulada del modo demo (`?demo` o un iframe llamado DEMO_FRAME_NAME).
//
// La landing embebe la app real en iframes para enseñar Spotify y la biblioteca
// sin capturas que haya que rehacer. Los visitantes no tienen el servidor local,
// así que aquí se responde a /api/* con datos inventados: artistas y canciones ficticios.
// Lo que se cambia en la demo vive solo en memoria y se pierde al recargar.

const PLAYLIST_ID = 'DemoLateNightSelects01'
const PLAYLIST_URL = `https://open.spotify.com/playlist/${PLAYLIST_ID}`
const PLAYLIST_NAME = 'Late Night Selects'
const TAB_KEY = `spotify::${PLAYLIST_URL}`

// ---- portadas: degradados SVG, sin peticiones externas -----------------------
function cover(hueA, hueB, label) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 300">`
    + `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">`
    + `<stop offset="0" stop-color="hsl(${hueA} 70% 45%)"/><stop offset="1" stop-color="hsl(${hueB} 75% 18%)"/>`
    + `</linearGradient></defs><rect width="300" height="300" fill="url(#g)"/>`
    + `<circle cx="225" cy="80" r="46" fill="white" fill-opacity=".12"/>`
    + `<text x="24" y="270" font-family="Inter,Arial,sans-serif" font-size="34" font-weight="700" fill="white" fill-opacity=".9">${label}</text>`
    + `</svg>`
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}

// Id de Spotify falso pero con el formato real (22 caracteres alfanuméricos).
function fakeId(seed) {
  return `Demo${seed}`.padEnd(22, 'x').slice(0, 22)
}

const TRACKS = [
  { id: 'Glasshouse', name: 'Glasshouse (Extended Mix)', artists: 'Nora Vell', album: 'Glasshouse EP', ms: 402000, hues: [190, 250], bpm: 124 },
  { id: 'SubwayLights', name: 'Subway Lights', artists: 'Kaito Mori Lune', album: 'Transit', ms: 425000, hues: [320, 260], bpm: 126 },
  { id: 'PaperMoons', name: 'Paper Moons (Original Mix)', artists: 'Halden', album: 'Paper Moons', ms: 378000, hues: [40, 10], bpm: 122 },
  { id: 'NightShift', name: 'Night Shift', artists: 'Ossia Grant', album: 'Night Shift', ms: 354000, hues: [150, 200], bpm: 125 },
  { id: 'VelvetStatic', name: 'Velvet Static', artists: 'Marlo Reyes', album: 'Velvet Static EP', ms: 390000, hues: [280, 330], bpm: 123 },
  { id: 'LowTide', name: 'Low Tide', artists: 'Tamsin Ode', album: 'Shorelines', ms: 432000, hues: [200, 170], bpm: 120 },
  { id: 'CopperHours', name: 'Copper Hours (Dub)', artists: 'Brevik', album: 'Copper Hours', ms: 361000, hues: [25, 350], bpm: 127 },
  { id: 'Afterglow', name: 'Afterglow', artists: 'The Quiet Index', album: 'Afterglow', ms: 347000, hues: [60, 30], bpm: 121 },
].map((track) => ({
  ...track,
  spotifyId: fakeId(track.id),
  cover: cover(track.hues[0], track.hues[1], track.artists.split(' ')[0]),
}))

const playlistTracks = TRACKS.map((track) => ({
  track_name: track.name,
  artists: track.artists,
  album: track.album,
  duration_ms: String(track.ms),
  spotify_url: `https://open.spotify.com/track/${track.spotifyId}`,
  spotify_preview: '',
  search_query: `${track.artists} ${track.name}`,
  cover_url: track.cover,
}))

// ---- resultados de Soulseek ---------------------------------------------------
const PEERS = [
  { user: 'deepcrate', root: 'Music\\Electronic', speed: 4_200_000 },
  { user: 'vinyl_ghost', root: 'Shared\\House & Techno', speed: 1_900_000 },
  { user: 'nightbus', root: 'DJ\\Promos\\2026', speed: 6_800_000 },
  { user: 'lowend_archive', root: 'Archive\\Lossless', speed: 950_000 },
  { user: 'tapeloop', root: 'mp3\\Electronic', speed: 2_600_000 },
]

const FORMATS = [
  { ext: 'aiff', bitrate: 1411000, bitDepth: 16, sampleRate: 44100, bytesPerSec: 176400 },
  { ext: 'flac', bitrate: 950000, bitDepth: 24, sampleRate: 48000, bytesPerSec: 120000 },
  { ext: 'mp3', bitrate: 320000, bytesPerSec: 40000 },
  { ext: 'wav', bitrate: 1411000, bitDepth: 16, sampleRate: 44100, bytesPerSec: 176400 },
  { ext: 'mp3', bitrate: 256000, bytesPerSec: 32000 },
]

function resultsFor(artists, title, seconds, count = 5) {
  return Array.from({ length: count }, (_, i) => {
    const peer = PEERS[i % PEERS.length]
    const format = FORMATS[(i * 2 + title.length) % FORMATS.length]
    return {
      username: peer.user,
      filename: `${peer.root}\\${artists}\\${artists} - ${title}.${format.ext}`,
      size: Math.round(seconds * format.bytesPerSec),
      bitrate: format.bitrate,
      ...(format.bitDepth ? { bitDepth: format.bitDepth, sampleRate: format.sampleRate } : {}),
      length: seconds,
      extension: format.ext,
      speed: peer.speed,
    }
  })
}

// Pistas ya buscadas al abrir la demo (el resto se puede buscar desde la tarjeta).
const searchCache = [1, 3, 4, 5].map((index) => {
  const track = TRACKS[index]
  const results = resultsFor(track.artists, track.name, Math.round(track.ms / 1000))
  return {
    trackKey: track.spotifyId,
    query: `${track.artists} ${track.name}`,
    status: 'completed',
    resultsCount: results.length,
    raw: { status: 'completed', state: 'completed', isComplete: true, resultsCount: results.length, results },
  }
})

// ---- biblioteca ---------------------------------------------------------------
const LIBRARY = [
  // Las dos primeras son canciones de la playlist ya descargadas.
  { folder: PLAYLIST_NAME, track: TRACKS[0], ext: 'aiff' },
  { folder: PLAYLIST_NAME, track: TRACKS[2], ext: 'flac' },
  { folder: PLAYLIST_NAME, artists: 'Iris Calder', name: 'Halflight', hues: [210, 280], bpm: 123, seconds: 384, ext: 'mp3' },
  { folder: PLAYLIST_NAME, artists: 'Juno Pierce', name: 'Under the Overpass', hues: [0, 300], bpm: 125, seconds: 411, ext: 'aiff' },
  { folder: 'Warm-up', artists: 'Sela Brandt', name: 'Morning Glass', hues: [45, 90], bpm: 118, seconds: 356, ext: 'flac' },
  { folder: 'Warm-up', artists: 'Oren Vale', name: 'Slow Orbit', hues: [180, 220], bpm: 117, seconds: 402, ext: 'mp3' },
  { folder: 'Warm-up', artists: 'Ama Lind', name: 'Soft Focus (Club Mix)', hues: [300, 340], bpm: 119, seconds: 371, ext: 'aiff' },
  { folder: 'Warm-up', artists: 'Pell & Rowe', name: 'Driftwood', hues: [130, 160], bpm: 120, seconds: 395, ext: 'wav' },
  { folder: 'Peak Time', artists: 'Kestrel Unit', name: 'Pressure Point', hues: [350, 20], bpm: 130, seconds: 344, ext: 'aiff' },
  { folder: 'Peak Time', artists: 'Dova Kane', name: 'Strobe Theory', hues: [260, 220], bpm: 132, seconds: 362, ext: 'mp3' },
  { folder: 'Peak Time', artists: 'Ilse Marr', name: 'Concrete Bloom', hues: [10, 40], bpm: 129, seconds: 377, ext: 'flac' },
  { folder: 'Peak Time/Edits', artists: 'Teo Lark', name: 'Wire (Edit)', hues: [170, 120], bpm: 131, seconds: 298, ext: 'mp3' },
]

const BITRATES = { aiff: 1411000, wav: 1411000, flac: 980000, mp3: 320000 }

const libraryItems = LIBRARY.map((item) => {
  const artists = item.track?.artists || item.artists
  const name = item.track?.name || item.name
  const seconds = item.track ? Math.round(item.track.ms / 1000) : item.seconds
  const path = `${item.folder}/${artists} - ${name}.${item.ext}`
  const bitrate = BITRATES[item.ext]
  return {
    path,
    artists,
    name,
    album: item.track?.album || '',
    seconds,
    bitrate,
    size: Math.round((seconds * bitrate) / 8),
    bpm: item.track?.bpm || item.bpm,
    cover: item.track?.cover || cover(item.hues[0], item.hues[1], artists.split(' ')[0]),
    spotifyId: item.track?.spotifyId || '',
  }
})

function libraryIndex() {
  const index = {}
  for (const item of libraryItems) {
    const entry = {
      track_name: item.name,
      artists: item.artists,
      album: item.album,
      path: item.path,
      cover_url: item.cover,
      cover_source_url: '',
      bpm: item.bpm,
    }
    index[`file:${item.path}`] = { ...entry, track_key: `file:${item.path}` }
    if (item.spotifyId) index[item.spotifyId] = { ...entry, track_key: item.spotifyId }
  }
  return index
}

function diagnostics() {
  const folders = new Set()
  libraryItems.forEach((item) => {
    const parts = item.path.split('/').slice(0, -1)
    parts.forEach((_, i) => folders.add(parts.slice(0, i + 1).join('/')))
  })
  return {
    previews: [],
    downloads: libraryItems.map((item) => ({
      path: item.path,
      size: item.size,
      dir: 'downloads',
      duration: item.seconds,
      bitrate: item.bitrate,
    })),
    download_directories: [...folders].sort((a, b) => a.localeCompare(b)),
    library_index: libraryIndex(),
    transfers: [],
    configuration: {
      backend: { ready: true },
      spotify: { clientIdConfigured: true, clientSecretConfigured: true },
      slskd: {
        url: 'http://127.0.0.1:5030',
        reachable: true,
        serverState: 'Connected, LoggedIn',
        loggedIn: true,
        apiKeyConfigured: true,
        executableConfigured: true,
        executableExists: true,
      },
      downloads: { path: 'C:\\Users\\demo\\Music\\spotify2soulseek', exists: true },
    },
  }
}

const SPOTIFY_PLAYLISTS = [
  { id: PLAYLIST_ID, name: PLAYLIST_NAME, url: PLAYLIST_URL, kind: 'mine', owner: 'demo', image: TRACKS[0].cover, track_count: TRACKS.length },
  { id: fakeId('WarmUp'), name: 'Warm-up', url: `https://open.spotify.com/playlist/${fakeId('WarmUp')}`, kind: 'mine', owner: 'demo', image: cover(45, 90, 'Warm'), track_count: 24 },
  { id: fakeId('PeakTime'), name: 'Peak Time', url: `https://open.spotify.com/playlist/${fakeId('PeakTime')}`, kind: 'mine', owner: 'demo', image: cover(350, 20, 'Peak'), track_count: 31 },
  { id: fakeId('Sunday'), name: 'Sunday Digging', url: `https://open.spotify.com/playlist/${fakeId('Sunday')}`, kind: 'followed', owner: 'friend', image: cover(150, 200, 'Sun'), track_count: 58 },
]

const CONFIG = {
  downloads_dir: 'C:\\Users\\demo\\Music\\spotify2soulseek',
  soulseek_username: 'demo_dj',
  spotify_client_id: 'demo',
  spotify_client_secret_configured: true,
  slskd_api_key_configured: true,
  download_concurrency: 3,
}

const LOGS = [
  '[web] demo: datos de ejemplo, nada se descarga de verdad',
  `[spotify] ${TRACKS.length} pista(s) cargadas de "${PLAYLIST_NAME}"`,
  '[slskd] conectado a Soulseek como demo_dj',
]

// ---- estado en memoria ----------------------------------------------------------
const state = {
  tabs: { tabs: [{ key: TAB_KEY, url: PLAYLIST_URL, provider: 'spotify', name: PLAYLIST_NAME }], active: TAB_KEY },
  snapshots: { [TAB_KEY]: { url: PLAYLIST_URL, provider: 'spotify', tracks: playlistTracks, playlist_name: PLAYLIST_NAME, outputFolderName: '' } },
  searchCache: { [PLAYLIST_URL]: searchCache },
  searches: {},
  nextSearchId: 1,
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })
}

function readBody(options) {
  try {
    return JSON.parse(options?.body || '{}')
  } catch {
    return {}
  }
}

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** Responde como lo haría el servidor local, con datos de ejemplo. */
export async function demoResponse(path, options = {}) {
  const url = new URL(path, 'http://demo.local')
  const route = url.pathname
  const method = String(options.method || 'GET').toUpperCase()
  const body = method === 'GET' ? {} : readBody(options)
  const param = (name) => url.searchParams.get(name) || ''

  if (route === '/api/config') return json(CONFIG)
  if (route === '/api/diagnostics') return json(diagnostics())
  if (route === '/api/library/index') return json({ library_index: libraryIndex() })
  if (route === '/api/logs') return json(LOGS)
  if (route === '/api/spotify/auth/status') return json({ status: 'authenticated', error: null })
  if (route === '/api/spotify/playlists') return json({ playlists: SPOTIFY_PLAYLISTS })
  if (route === '/api/agent/ping') return json({ ok: true })

  if (route === '/api/storage/playlist-tabs') {
    if (method === 'PUT') state.tabs = { tabs: body.tabs || [], active: body.active || null, actives: body.actives || {} }
    return json(state.tabs)
  }
  if (route === '/api/storage/playlist-snapshot') {
    const key = body.playlist_key || param('playlist_key')
    if (method === 'PUT') state.snapshots[key] = body.snapshot
    if (method === 'DELETE') delete state.snapshots[key]
    return json(state.snapshots[key] || {})
  }
  if (route === '/api/storage/search-cache') {
    const key = body.playlist_url || param('playlist_url')
    if (method === 'PUT') state.searchCache[key] = body.searches || []
    return json({ searches: state.searchCache[key] || [] })
  }
  if (route === '/api/storage/history') return json(method === 'GET' ? [{ url: PLAYLIST_URL, name: PLAYLIST_NAME }] : { ok: true })
  if (route === '/api/storage/search-preferences') return json(method === 'GET' ? { pickMode: 'quality', formatPref: 'any', formatFilters: ['mp3', 'wav', 'aiff', 'flac'] } : { ok: true })
  if (route === '/api/storage/output-folder') return json({ folderName: null })
  if (route === '/api/storage/saved-folders') return json(method === 'GET' ? { folders: [] } : { ok: true })
  if (route === '/api/playlist/status') return json({ statuses: {} })

  // Cualquier otra playlist o texto: devuelve la de ejemplo.
  if (route === '/api/preview') {
    await delay(400)
    return json({ tracks: playlistTracks, playlist_name: PLAYLIST_NAME, source: 'spotify' })
  }

  // Búsquedas: se completan casi al instante con resultados inventados.
  if (route === '/api/search_soulseek' && method === 'POST') {
    const query = String(body.query || '').trim()
    const searchId = `demo-${state.nextSearchId++}`
    const [artists, ...rest] = query.split(' ')
    state.searches[searchId] = { query, results: resultsFor(artists || 'Unknown', rest.join(' ') || query, 360, 4) }
    return json({ searchId, query, status: 'InProgress', resultsCount: 0 })
  }
  const searchMatch = route.match(/^\/api\/search_soulseek\/([^/]+)$/)
  if (searchMatch) {
    const search = state.searches[searchMatch[1]]
    if (!search) return json({ error: 'Búsqueda no encontrada' }, 404)
    return json({ status: 'Completed', state: 'Completed', isComplete: true, resultsCount: search.results.length, results: search.results })
  }
  if (route === '/api/soulseek/users/status') {
    return json({ statuses: Object.fromEntries((body.usernames || []).map((name) => [name, 'Online'])) })
  }

  // Descargas, previews y cambios en la biblioteca: no se pueden hacer en la demo.
  if (['/api/download', '/api/preview_audio', '/api/spotify/preview/download'].includes(route)) {
    return json({ error: 'Esto es una demo: descarga la app para bajar música de verdad.', status: 'unavailable' }, 400)
  }
  if (method !== 'GET') return json({ error: 'No disponible en la demo' }, 400)
  return json({})
}
