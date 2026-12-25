// Enlaces de playlists de YouTube y sets de SoundCloud (el backend los lee en
// backend/external_playlist.py).

export const SOURCE_LABELS = { youtube: 'YouTube', soundcloud: 'SoundCloud' }

const YOUTUBE_HOSTS = ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be']
const SOUNDCLOUD_HOSTS = ['soundcloud.com', 'www.soundcloud.com', 'm.soundcloud.com']
// Listas que YouTube genera al vuelo («Mix») o que solo ve su dueño: no se pueden leer.
const UNREADABLE_LIST = /^(RD(?!CLAK)|WL$|LL$|LM$)/

/**
 * { source, url, single } si el texto es el enlace de una playlist; si no, null.
 * url queda sin parámetros de seguimiento, para que la misma playlist sea siempre la
 * misma pestaña. single: el enlace es de un video concreto abierto dentro de una playlist.
 */
export function parseExternalPlaylist(text) {
  const raw = String(text || '').trim()
  if (/\s/.test(raw)) return null
  let link
  try {
    link = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`)
  } catch {
    return null
  }
  const host = link.hostname.toLowerCase()
  const path = link.pathname.split('/').filter(Boolean)
  if (YOUTUBE_HOSTS.includes(host)) {
    const list = link.searchParams.get('list')
    if (!list) return null
    const single = path[0] !== 'playlist'
    if (single && UNREADABLE_LIST.test(list)) return null
    return { source: 'youtube', url: `https://www.youtube.com/playlist?list=${encodeURIComponent(list)}`, single }
  }
  if (SOUNDCLOUD_HOSTS.includes(host) && path.length >= 3 && path[1].toLowerCase() === 'sets') {
    return { source: 'soundcloud', url: `https://soundcloud.com/${path.join('/')}`, single: false }
  }
  return null
}

/** Enlace corto de SoundCloud: puede ser un tema o una playlist; lo resuelve el backend. */
export const isSoundcloudShortLink = (text) => /^https?:\/\/(on\.soundcloud\.com|soundcloud\.app\.goo\.gl)\/\S+$/i.test(String(text || '').trim())
