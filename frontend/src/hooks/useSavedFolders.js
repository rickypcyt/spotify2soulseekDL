import { useSyncExternalStore } from 'react'
import { request, requestJson } from '../api/client'

// Carpetas guardadas ({ source, username, directory, name, savedAt, query }).
// source: 'soulseek' | 'youtube' | 'soundcloud'
// Para soulseek: username, directory
// Para youtube/soundcloud: query (término de búsqueda)
// Store compartido: el modal «Ir a carpeta» (uno por resultado) y la sección
// «Carpetas» ven siempre la misma lista sin pasarla por props.
let folders = []
let loaded = false
let loading = null
const listeners = new Set()

function emit() {
  listeners.forEach((listener) => listener())
}

function subscribe(listener) {
  listeners.add(listener)
  if (!loaded && !loading) {
    loading = requestJson('/api/storage/saved-folders')
      .then((data) => {
        // Las carpetas guardadas antes de existir «source» son todas de Soulseek.
        folders = Array.isArray(data?.folders)
          ? data.folders.map((folder) => ({ ...folder, source: folder.source || 'soulseek' }))
          : []
      })
      .catch(() => {})
      .finally(() => {
        loaded = true
        loading = null
        emit()
      })
  }
  return () => listeners.delete(listener)
}

function persist(next) {
  folders = next
  emit()
  request('/api/storage/saved-folders', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ folders: next }),
  }).catch(() => {})
}

const sameFolder = (a, b) => {
  if (a.source === 'soulseek' && b.source === 'soulseek') {
    return a.username === b.username && a.directory === b.directory
  }
  if (a.source === b.source && a.source !== 'soulseek') {
    return a.query === b.query
  }
  return false
}

export function defaultFolderName(directory) {
  return String(directory || '').split(/[\\/]/).filter(Boolean).slice(-2).join(' / ')
}

// Al abrir una carpeta de un usuario desconectado, el backend devuelve la última
// lista conocida ({ cached: true, cachedAt, offlineError }).
export function cachedNotice(cached) {
  const date = cached?.at ? new Date(cached.at) : null
  const when = date && !Number.isNaN(date.getTime()) ? ` del ${date.toLocaleString()}` : ''
  const reason = cached?.reason ? `${cached.reason} ` : ''
  return `${reason}Mostrando la lista guardada${when}; descargar o escuchar funcionará cuando vuelva a conectarse.`
}

export function isFolderSaved(target) {
  return Boolean(target) && folders.some((folder) => sameFolder(folder, target))
}

export function saveFolder({ source = 'soulseek', username, directory, name, query }) {
  if (source === 'soulseek' && (!username || !directory)) return
  if (source !== 'soulseek' && !query) return
  if (isFolderSaved({ source, username, directory, query })) return
  const newFolder = {
    source,
    savedAt: new Date().toISOString(),
  }
  if (source === 'soulseek') {
    newFolder.username = username
    newFolder.directory = directory
    newFolder.name = name || defaultFolderName(directory)
  } else {
    newFolder.query = query
    newFolder.name = name || query
  }
  persist([newFolder, ...folders])
}

export function removeFolder(target) {
  persist(folders.filter((folder) => !sameFolder(folder, target)))
}

export function renameFolder(target, name) {
  persist(folders.map((folder) => (sameFolder(folder, target) ? { ...folder, name: name.trim() || defaultFolderName(folder.directory) } : folder)))
}

export function useSavedFolders() {
  const list = useSyncExternalStore(subscribe, () => folders)
  const ready = useSyncExternalStore(subscribe, () => loaded)
  return { folders: list, loaded: ready }
}
