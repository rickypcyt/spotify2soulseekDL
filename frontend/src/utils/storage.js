import { requestJson, request } from '../api/client'
import { getSpotifyTrackId } from './spotify'

const SEARCH_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000
let searchCacheSaveQueue = Promise.resolve()

const PICK_MODES = ['quality', 'speed', 'longest', 'balanced']
const FORMAT_PREFS = ['any', 'mp3', 'wav', 'aiff', 'flac']
export const MIN_BITRATES = [0, 128, 192, 256, 320]
const FORMAT_FILTERS = ['mp3', 'wav', 'aiff', 'flac']

// ---- history ---------------------------------------------------------------
export function getHistoryLabel(url, index) {
  try {
    const parsed = new URL(url)
    const parts = parsed.pathname.split('/').filter(Boolean)
    const id = parts.at(-1)
    return id ? `Playlist ${index + 1} · ${id}` : `Playlist guardada ${index + 1}`
  } catch {
    return `Playlist guardada ${index + 1}`
  }
}

export function normalizeHistory(entries) {
  return (Array.isArray(entries) ? entries : [])
    .map((entry, index) => {
      const item = typeof entry === 'string' ? { url: entry } : entry
      if (!item?.url) return null
      return {
        url: item.url,
        name: item.name || item.title || getHistoryLabel(item.url, index),
      }
    })
    .filter(Boolean)
}

export async function loadHistory() {
  try {
    return normalizeHistory(await requestJson('/api/storage/history'))
  } catch {
    return []
  }
}

export async function saveHistory(history) {
  try {
    await request('/api/storage/history', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ entries: normalizeHistory(history).slice(0, 20) }),
    })
  } catch {}
}

export async function clearHistory() {
  try {
    await request('/api/storage/history', { method: 'DELETE' })
  } catch {}
}

// ---- search preferences ----------------------------------------------------
export async function loadSearchPreferences() {
  try {
    const saved = await requestJson('/api/storage/search-preferences')
    const formatFilters = Array.isArray(saved?.formatFilters)
      ? saved.formatFilters.filter((format) => FORMAT_FILTERS.includes(format))
      : FORMAT_FILTERS
    return {
      pickMode: PICK_MODES.includes(saved?.pickMode) ? saved.pickMode : 'quality',
      formatPref: FORMAT_PREFS.includes(saved?.formatPref) ? saved.formatPref : 'any',
      formatFilters: formatFilters.length > 0 ? formatFilters : FORMAT_FILTERS,
      minBitrate: MIN_BITRATES.includes(saved?.minBitrate) ? saved.minBitrate : 0,
    }
  } catch {
    return { pickMode: 'quality', formatPref: 'any', formatFilters: FORMAT_FILTERS, minBitrate: 0 }
  }
}

export async function saveSearchPreferences(pickMode, formatPref, formatFilters, minBitrate) {
  try {
    await request('/api/storage/search-preferences', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pickMode, formatPref, formatFilters, minBitrate }),
    })
  } catch {}
}

// ---- nombre de un link de Spotify -------------------------------------------
const SPOTIFY_LINK_RE = /(?:open\.spotify\.com\/|spotify:)(track|album|playlist|artist)[/:]/

export function isSpotifyLink(url) {
  return SPOTIFY_LINK_RE.test(String(url || ''))
}

export async function fetchSpotifyLinkName(url) {
  if (!isSpotifyLink(url)) return ''
  try {
    const data = await requestJson(`/api/spotify/link-name?url=${encodeURIComponent(url)}`)
    return data?.name || ''
  } catch {
    return ''
  }
}

// ---- playlist tabs ---------------------------------------------------------
export async function loadPlaylistTabs() {
  try {
    const data = await requestJson('/api/storage/playlist-tabs')
    return {
      tabs: Array.isArray(data?.tabs) ? data.tabs.filter((t) => t && t.key && t.url) : [],
      active: data?.active || null,
      actives: data?.actives && typeof data.actives === 'object' ? data.actives : {},
    }
  } catch {
    return { tabs: [], active: null, actives: {} }
  }
}

export async function savePlaylistTabs(tabs, active, actives = {}) {
  try {
    await request('/api/storage/playlist-tabs', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tabs, active, actives }),
    })
  } catch {}
}

// ---- playlist snapshots (tracks por pestaña) --------------------------------
export async function loadPlaylistSnapshot(playlistKey) {
  if (!playlistKey) return {}
  try {
    return await requestJson(`/api/storage/playlist-snapshot?playlist_key=${encodeURIComponent(playlistKey)}`)
  } catch {
    return {}
  }
}

export async function savePlaylistSnapshot(playlistKey, snapshot) {
  if (!playlistKey) return
  try {
    await request('/api/storage/playlist-snapshot', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playlist_key: playlistKey, snapshot }),
    })
  } catch {}
}

export async function deletePlaylistSnapshot(playlistKey) {
  if (!playlistKey) return
  try {
    await request(`/api/storage/playlist-snapshot?playlist_key=${encodeURIComponent(playlistKey)}`, {
      method: 'DELETE',
    })
  } catch {}
}

// ---- output folder preferences ---------------------------------------------
export async function getOutputFolderPreference(url) {
  if (!url) return undefined
  try {
    const data = await requestJson(`/api/storage/output-folder?playlist_url=${encodeURIComponent(url)}`)
    return data.folderName ?? undefined
  } catch {
    return undefined
  }
}

export async function setOutputFolderPreference(url, folderName) {
  if (!url) return
  try {
    await request('/api/storage/output-folder', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playlist_url: url, folder_name: folderName || '' }),
    })
  } catch {}
}

// ---- search cache ----------------------------------------------------------
export async function loadSearchCache(url, tracks) {
  if (!url) return []
  try {
    const data = await requestJson(`/api/storage/search-cache?playlist_url=${encodeURIComponent(url)}`)
    const searches = data.searches || []
    return searches
      .map((search) => {
        const trackIndex = tracks.findIndex((track) =>
          (search.trackKey && getSpotifyTrackId(track.spotify_url) === search.trackKey) ||
          track.search_query === search.query
        )
        return trackIndex < 0
          ? null
          : {
              ...search,
              trackIndex,
              searchId: null,
              status: 'completed',
              cached: true,
              raw: search.raw ? { ...search.raw, status: 'completed', state: 'completed' } : search.raw,
            }
      })
      .filter(Boolean)
  } catch {
    return []
  }
}

export async function saveSearchCache(url, searches) {
  if (!url) return
  const TERMINAL = new Set(['completed', 'complete', 'finished', 'failed', 'error', 'cancelled', 'canceled'])
  const cacheable = searches
    .filter((search) => {
      if (!search.raw) return false
      const status = String(search.status || search.raw?.status || '').toLowerCase()
      const hasResults = Array.isArray(search.raw.results) && search.raw.results.length > 0
      return hasResults || TERMINAL.has(status)
    })
    .map((search) => ({
      ...search,
      status: 'completed',
      raw: {
        ...search.raw,
        responses: undefined, // copia cruda de versiones antiguas: ya está en results
        status: 'completed',
        state: 'completed',
        results: Array.isArray(search.raw.results) ? search.raw.results.slice(0, 100) : [],
      },
    }))

  searchCacheSaveQueue = searchCacheSaveQueue
    .catch(() => {})
    .then(() => request('/api/storage/search-cache', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playlist_url: url, searches: cacheable }),
    }))
    .catch(() => {})
  await searchCacheSaveQueue
}
