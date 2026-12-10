// Cliente de la API local.
//
// Modo local (interfaz servida por el exe): rutas relativas `/api/...`, sin token.
// Modo web (build con VITE_API_BASE, publicada en Vercel): las rutas apuntan
// al servidor del PC (`http://127.0.0.1:5000`) y llevan el token de emparejamiento,
// en cabecera para fetch y como query param para <img>/<audio>/<a>.

const BUILD_API_BASE = (import.meta.env.VITE_API_BASE || '').replace(/\/$/, '')
const STORAGE_KEY = 'agent-connection'
const TOKEN_HEADER = 'X-Agent-Token'
const TOKEN_QUERY = 'agent_token'

export const REMOTE_MODE = Boolean(BUILD_API_BASE)
export const AGENT_UNAUTHORIZED_EVENT = 'agent-unauthorized'

let connection = { apiBase: BUILD_API_BASE, token: '' }
if (REMOTE_MODE) {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}')
    if (isLoopbackApiBase(saved.apiBase)) connection.apiBase = saved.apiBase
    if (typeof saved.token === 'string') connection.token = saved.token
  } catch {
    // almacenamiento corrupto: se usa la conexión por defecto
  }
}

/** Solo se aceptan servidores en este PC: evita que un enlace manipulado
 *  haga que la interfaz hable con un servidor ajeno. */
export function isLoopbackApiBase(value) {
  try {
    const url = new URL(value)
    return url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) && url.pathname === '/'
  } catch {
    return false
  }
}

export function getAgentConnection() {
  return { ...connection }
}

export function setAgentConnection(next) {
  connection = { ...connection, ...next }
  if (connection.apiBase) connection.apiBase = connection.apiBase.replace(/\/$/, '')
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(connection))
  } catch {
    // sin almacenamiento: la conexión dura lo que dure la pestaña
  }
}

/** URL absoluta de un recurso de la API, apta para src/href. */
export function apiUrl(path) {
  if (!REMOTE_MODE || typeof path !== 'string' || !path.startsWith('/api/')) return path
  const url = `${connection.apiBase}${path}`
  if (!connection.token) return url
  return `${url}${url.includes('?') ? '&' : '?'}${TOKEN_QUERY}=${encodeURIComponent(connection.token)}`
}

function withAuth(options) {
  if (!REMOTE_MODE || !connection.token) return options
  const headers = new Headers(options.headers || {})
  headers.set(TOKEN_HEADER, connection.token)
  return { ...options, headers }
}

export async function request(path, options = {}) {
  const url = REMOTE_MODE && path.startsWith('/api/') ? `${connection.apiBase}${path}` : path
  const response = await fetch(url, withAuth(options))
  if (REMOTE_MODE && response.status === 401) {
    window.dispatchEvent(new Event(AGENT_UNAUTHORIZED_EVENT))
  }
  return response
}

export async function requestJson(path, options = {}) {
  const response = await request(path, options)
  const data = await response.json().catch(() => ({}))
  if (!response.ok) {
    const error = new Error(data.error || `Request failed with status ${response.status}`)
    error.status = response.status
    error.data = data
    throw error
  }
  return data
}
