import { useSyncExternalStore } from 'react'
import { request, requestJson } from '../api/client'

// Carpetas de Soulseek guardadas ({ username, directory, name, savedAt }).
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
        folders = Array.isArray(data?.folders) ? data.folders : []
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

const sameFolder = (a, b) => a.username === b.username && a.directory === b.directory

export function defaultFolderName(directory) {
  return String(directory || '').split(/[\\/]/).filter(Boolean).slice(-2).join(' / ')
}

export function isFolderSaved(target) {
  return Boolean(target) && folders.some((folder) => sameFolder(folder, target))
}

export function saveFolder({ username, directory, name }) {
  if (!username || !directory || isFolderSaved({ username, directory })) return
  persist([{ username, directory, name: name || defaultFolderName(directory), savedAt: new Date().toISOString() }, ...folders])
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
