import { FILE_DRAG_TYPE } from '../constants'
import { ROOT_PLAYLIST } from '../player/buildPlaylists'

// Elementos especiales del árbol lateral (las playlists usan su ruta de carpeta).
export const ALL_KEY = '__all__'
export const ROOT_KEY = '__root__'
// Archivos temporales (previews de Soulseek, descargas externas sin guardar): una
// playlist más del lateral. No es destino de arrastre: se sale de ella, no se entra.
export const TEMP_KEY = '__temp__'
export const TEMP_PLAYLIST = 'Temporales'
export const TEMP_SOURCE = 'temporales'

const byName = (a, b) => a.name.localeCompare(b.name)
// Canciones de más antigua a más nueva según cuándo se añadieron a la biblioteca;
// las que no traen fecha quedan al final en orden alfabético.
const byCreated = (a, b) =>
  (a.created ?? Number.MAX_SAFE_INTEGER) - (b.created ?? Number.MAX_SAFE_INTEGER) || byName(a, b)

// Canciones que se prueban para la portada de una playlist (si una no tiene, la siguiente).
const COVER_CANDIDATES = 4

/** Portadas posibles de una playlist: sus primeras canciones en el orden de la
 *  lista y, si no tiene, las de sus subcarpetas. */
export function playlistCoverCandidates(node, coverFor) {
  if (!node) return []
  const own = [...node.files].sort(byCreated)
  const files = own.length ? own : collectFiles(node).sort(byCreated)
  return files.slice(0, COVER_CANDIDATES).map((file) => coverFor(file.path)).filter(Boolean)
}

/** Nodo del árbol para una ruta "a/b/c" (o null si no existe). */
export function nodeAt(tree, path) {
  if (!path) return tree
  let node = tree
  for (const part of path.split('/')) {
    node = node?.folders?.[part]
    if (!node) return null
  }
  return node
}

/** Todos los archivos bajo un nodo, recursivamente. */
export function collectFiles(node) {
  if (!node) return []
  return [
    ...node.files,
    ...Object.values(node.folders).flatMap((child) => collectFiles(child)),
  ]
}

/** Canciones que muestra la lista central para un elemento del árbol. */
export function filesForKey(tree, key) {
  if (key === ALL_KEY) return collectFiles(tree).sort(byCreated)
  if (key === ROOT_KEY) return [...tree.files].sort(byCreated)
  return [...(nodeAt(tree, key)?.files || [])].sort(byCreated)
}

/** Subplaylists directas de una carpeta, ordenadas. */
export function childFolders(tree, key) {
  if (key === ALL_KEY || key === ROOT_KEY || key === TEMP_KEY) return []
  const node = nodeAt(tree, key)
  return node ? Object.keys(node.folders).sort((a, b) => a.localeCompare(b)).map((name) => `${key}/${name}`) : []
}

/** Playlist del reproductor a la que pertenece un archivo (su carpeta). */
export function playlistOf(path) {
  const index = path.lastIndexOf('/')
  return index === -1 ? ROOT_PLAYLIST : path.slice(0, index)
}

/** Clave del árbol a la que pertenece un archivo. */
export function keyOfFile(path) {
  const index = path.lastIndexOf('/')
  return index === -1 ? ROOT_KEY : path.slice(0, index)
}

export function labelForKey(key) {
  if (key === ALL_KEY) return 'Todas las canciones'
  if (key === ROOT_KEY) return ROOT_PLAYLIST
  if (key === TEMP_KEY) return TEMP_PLAYLIST
  return key.split('/').pop()
}

/** ¿Se puede meter la carpeta ``path`` en ``target`` ('' = fuera de cualquier carpeta)?
 *  No en sí misma, ni en una de las suyas, ni donde ya está. */
export function canMoveFolder(path, target) {
  const parent = path.split('/').slice(0, -1).join('/')
  return target !== parent && target !== path && !target.startsWith(`${path}/`)
}

/** Destino de carpeta al soltar sobre un elemento ('' = sin playlist; null = no admite). */
export function dropTargetForKey(key) {
  if (key === ALL_KEY || key === TEMP_KEY) return null
  if (key === ROOT_KEY) return ''
  return key
}

export function formatTotalDuration(seconds) {
  const total = Math.round(seconds)
  if (!total) return ''
  if (total < 60) return `${total} s`
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  return hours ? `${hours} h ${minutes} min` : `${minutes} min`
}

export function formatClock(seconds) {
  const total = Math.floor(Number(seconds) || 0)
  if (!total) return ''
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}

export function displayTitle(file, metadata = {}) {
  return metadata.trackName?.trim() || file.name.replace(/\.[^.]+$/, '')
}

/** Lee lo que se arrastra: una canción o varias (selección múltiple). */
export function readDraggedFiles(event) {
  try {
    const data = JSON.parse(event.dataTransfer.getData(FILE_DRAG_TYPE))
    const paths = Array.isArray(data?.paths) && data.paths.length ? data.paths : data?.path ? [data.path] : []
    return paths.map((path) => ({ dir: data.dir || 'downloads', path }))
  } catch {
    return []
  }
}

