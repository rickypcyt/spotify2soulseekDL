// Login de Spotify en Microsoft Edge (ver backend/desktop.py, open_spotify_login).
// Con la sesión abierta en Edge, «Abrir en Spotify» (que también va a Edge) te lleva a
// tu cuenta: canción entera, guardarla, añadirla a playlists. Los embeds de la app no
// la comparten (otra sesión): ahí siguen siendo vistas previas de 30 s.

export const SPOTIFY_LOGIN_EVENT = 'spotify-embed-login'
const STORAGE_KEY = 'spotify_embed_login' // 'done' · 'skip'

/** Solo en la app de escritorio (pywebview). En el navegador no hay ventana propia. */
export function canLoginToSpotify() {
  return typeof window !== 'undefined' && Boolean(window.pywebview?.api?.open_spotify_login)
}

export function spotifyLoginState() {
  try {
    return window.localStorage.getItem(STORAGE_KEY) || ''
  } catch {
    return ''
  }
}

export function setSpotifyLoginState(value) {
  try {
    window.localStorage.setItem(STORAGE_KEY, value)
  } catch {
    // sin almacenamiento: se volverá a preguntar
  }
}

/** Abre el login; al completarse, recuerda que ya se hizo y recarga los embeds. */
export async function loginToSpotify() {
  const open = window.pywebview?.api?.open_spotify_login
  if (!open) return false
  const ok = Boolean(await open())
  if (ok) {
    setSpotifyLoginState('done')
    window.dispatchEvent(new Event(SPOTIFY_LOGIN_EVENT))
  }
  return ok
}

/**
 * pywebview inyecta window.pywebview.api poco después de cargar la página
 * (evento «pywebviewready»). Resuelve true si estamos en la app de escritorio.
 */
export function whenSpotifyLoginAvailable(timeoutMs = 4000) {
  if (canLoginToSpotify()) return Promise.resolve(true)
  return new Promise((resolve) => {
    const done = () => {
      window.removeEventListener('pywebviewready', done)
      clearTimeout(timer)
      resolve(canLoginToSpotify())
    }
    const timer = setTimeout(done, timeoutMs)
    window.addEventListener('pywebviewready', done)
  })
}
