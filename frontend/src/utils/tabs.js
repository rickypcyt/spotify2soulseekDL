// Si la app se publica bajo una subruta (VITE_BASE=/algo/), las rutas la incluyen;
// en Vercel y servida por el exe vive en la raíz. BASE_URL lo fija Vite con `base`.
const BASE = import.meta.env.BASE_URL.replace(/\/$/, '')

export const TAB_PATHS = {
  main: `${BASE}/`,
  settings: `${BASE}/settings`,
  logs: `${BASE}/logs`,
  library: `${BASE}/library`,
}

export function tabFromPath(pathname) {
  const normalized = pathname.length > 1 ? pathname.replace(/\/$/, '') : pathname
  const match = Object.entries(TAB_PATHS).find(([, path]) => (path.length > 1 ? path.replace(/\/$/, '') : path) === normalized)
  return match ? match[0] : 'main'
}
