import { REMOTE_MODE } from '../api/client'

// Base de las rutas de la app:
// - servida por el exe (ventana o navegador local): la raíz.
// - en la web publicada: /app (la raíz es la landing de descarga).
// VITE_BASE (BASE_URL) se suma si se publica bajo una subruta.
export const APP_BASE = `${import.meta.env.BASE_URL.replace(/\/$/, '')}${REMOTE_MODE ? '/app' : ''}`

// Una sección por origen (Spotify, Soulseek, YouTube, SoundCloud, Bandcamp) + biblioteca, mixer, logs y ajustes.
// Si se añade una ruta aquí, añadirla también en backend/routes/pages.py.
export const TAB_PATHS = {
  spotify: `${APP_BASE}/`,
  soulseek: `${APP_BASE}/soulseek`,
  youtube: `${APP_BASE}/youtube`,
  soundcloud: `${APP_BASE}/soundcloud`,
  bandcamp: `${APP_BASE}/bandcamp`,
  library: `${APP_BASE}/library`,
  folders: `${APP_BASE}/folders`,
  mixer: `${APP_BASE}/mixer`,
  settings: `${APP_BASE}/settings`,
}

/** Secciones con pestañas de búsqueda (sesiones de PlaylistSession): su clave es el provider. */
export const SESSION_TABS = ['spotify', 'soulseek']

/** ¿Esta ruta es de la app (y no de la landing)? */
export function isAppPath(pathname) {
  return !REMOTE_MODE || pathname === APP_BASE || pathname.startsWith(`${APP_BASE}/`)
}

export function tabFromPath(pathname) {
  const normalized = pathname.length > 1 ? pathname.replace(/\/$/, '') : pathname
  const match = Object.entries(TAB_PATHS).find(([, path]) => (path.length > 1 ? path.replace(/\/$/, '') : path) === normalized)
  return match ? match[0] : 'spotify'
}
