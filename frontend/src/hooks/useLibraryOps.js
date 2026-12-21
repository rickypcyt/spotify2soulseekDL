import { useCallback, useState } from 'react'
import { useConfirm } from '../components/ConfirmDialog.jsx'
import { toast } from 'react-toastify'
import { request, requestJson } from '../api/client'
import { emitFileMoved, emitFolderMoved } from '../player/fileMoves'

const cleanFolder = (folder) => (folder || '').replace(/^[/\\]+|[/\\]+$/g, '')
const movedPath = (path, folder) => {
  const name = path.split('/').pop()
  const target = cleanFolder(folder)
  return target ? `${target}/${name}` : name
}

export function useLibraryOps({ fetchDiagnostics, patchDiagnostics }) {
  const confirm = useConfirm()
  const [newLibraryFolderName, setNewLibraryFolderName] = useState('')
  const [dragOverLibraryFolder, setDragOverLibraryFolder] = useState(null)

  // Borrado optimista: los archivos salen de la lista al instante; el servidor
  // borra en paralelo y el refresco final corrige (o los devuelve si falló).
  const deletePaths = useCallback(async (paths, dir = 'downloads') => {
    if (!paths.length) return
    const key = dir === 'previews' ? 'previews' : 'downloads'
    const gone = new Set(paths)
    patchDiagnostics?.((prev) => ({
      ...prev,
      [key]: (prev[key] || []).filter((file) => !gone.has(file.path)),
    }))
    const results = await Promise.all(paths.map(async (path) => {
      try {
        const response = await request('/api/delete', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path, dir }),
        })
        const data = await response.json().catch(() => ({}))
        if (!response.ok || data.error) throw new Error(data.error || 'No se pudo borrar el archivo')
        return null
      } catch (err) {
        return err.message
      }
    }))
    const failures = results.filter(Boolean)
    fetchDiagnostics()
    if (!failures.length) return
    if (paths.length === 1) toast.error(`No se pudo borrar: ${failures[0]}`)
    else toast.error(`No se pudieron borrar ${failures.length}`)
  }, [patchDiagnostics, fetchDiagnostics])

  const deleteItem = useCallback((path, dir) => deletePaths([path], dir), [deletePaths])

  const cleanupAll = useCallback(async () => {
    if (!await confirm('¿Borrar todos los temporales e incompletos?', { title: 'Limpiar temporales', confirmLabel: 'Limpiar' })) return
    try {
      await request('/api/cleanup', { method: 'POST' })
      fetchDiagnostics()
    } catch (err) {
      toast.error('No se pudieron limpiar los temporales: ' + err.message)
    }
  }, [fetchDiagnostics])

  const cancelTransfer = useCallback(async (username, filename) => {
    try {
      const response = await request('/api/cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, filename }),
      })
      if (!response.ok) throw new Error(`slskd ${response.status}`)
      await fetchDiagnostics()
    } catch (err) {
      toast.error(`No se pudo cancelar la transferencia: ${err.message}`)
    }
  }, [fetchDiagnostics])

  const saveTemporaryPreviewToLibrary = useCallback(async (path, folderName = '') => {
    const targetFolder = folderName.trim()
    if (!targetFolder) {
      toast.info('Escribe una carpeta de playlist para mover el preview')
      return false
    }
    try {
      const data = await requestJson('/api/preview/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path, folder_name: targetFolder }),
      })
      await fetchDiagnostics()
      // Ruta en la biblioteca (truthy igual que antes; quien la necesita la usa).
      return data?.path || true
    } catch (err) {
      toast.error('No se pudo mover a la biblioteca: ' + err.message)
      return false
    }
  }, [fetchDiagnostics])

  const renameLibraryFile = useCallback(async (path, { preview = false } = {}) => {
    const endpoint = preview ? '/api/library/rename/preview' : '/api/library/rename'
    try {
      const data = await requestJson(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path }),
      })
      if (!preview) {
        if (data?.path) emitFileMoved('downloads', path, data.path)
        await fetchDiagnostics()
      }
      return data
    } catch (err) {
      if (!preview) {
        toast.error('No se pudo renombrar el archivo: ' + err.message)
      } else {
        throw err
      }
    }
  }, [fetchDiagnostics])

  // Pide al servidor mover un archivo (descarga o temporal) a una playlist.
  const requestMove = useCallback((source, targetFolder) => (
    source.dir === 'previews'
      ? requestJson('/api/preview/save', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: source.path, folder_name: targetFolder }),
        })
      : requestJson('/api/library/move', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ source_dir: source.dir, source_path: source.path, target_folder: targetFolder }),
        })
  ), [])

  // Movimiento optimista: el archivo sale de la lista al instante y aparece en la
  // playlist destino; el servidor se entera después y el refresco final corrige
  // cualquier diferencia (o lo devuelve a su sitio si falló).
  const applyMoveLocally = useCallback((sources, targetFolder) => {
    patchDiagnostics?.((prev) => {
      const moving = { downloads: new Set(), previews: new Set() }
      for (const source of sources) moving[source.dir === 'previews' ? 'previews' : 'downloads'].add(source.path)
      const moved = []
      const keep = (list = [], set) => list.filter((file) => {
        if (!set.has(file.path)) return true
        moved.push(file)
        return false
      })
      const downloads = keep(prev.downloads, moving.downloads)
      const previews = keep(prev.previews, moving.previews)
      const taken = new Set(downloads.map((file) => file.path.toLowerCase()))
      for (const file of moved) {
        const path = movedPath(file.path, targetFolder)
        if (taken.has(path.toLowerCase())) continue
        taken.add(path.toLowerCase())
        downloads.push({ ...file, path, dir: 'downloads' })
      }
      return { ...prev, downloads, previews }
    })
  }, [patchDiagnostics])

  const moveLibraryFiles = useCallback(async (sources, targetFolder) => {
    if (!sources.length) return
    applyMoveLocally(sources, targetFolder)
    // El reproductor sigue a la canción al instante; el servidor confirma la ruta final.
    for (const source of sources) emitFileMoved(source.dir, source.path, movedPath(source.path, targetFolder))
    let moved = 0
    const failures = []
    for (const source of sources) {
      const guess = movedPath(source.path, targetFolder)
      try {
        const data = await requestMove(source, targetFolder)
        moved += 1
        if (data?.path && data.path !== guess) emitFileMoved('downloads', guess, data.path)
      } catch (err) {
        failures.push(`${source.path.split('/').pop()}: ${err.message}`)
        // Falló: la canción sigue donde estaba.
        if (source.dir === 'downloads') emitFileMoved('downloads', guess, source.path)
      }
    }
    await fetchDiagnostics()
    if (sources.length === 1) {
      if (!moved) toast.error('No se pudo mover el archivo: ' + failures[0].split(': ').slice(1).join(': '))
      return
    }
    if (failures.length) toast.error(`No se pudieron mover ${failures.length}: ${failures.slice(0, 3).join(' · ')}`)
  }, [applyMoveLocally, requestMove, fetchDiagnostics])

  const moveLibraryFile = useCallback(
    (source, targetFolder) => moveLibraryFiles([source], targetFolder),
    [moveLibraryFiles],
  )

  // Borrado múltiple: una confirmación, un refresco.
  const deleteLibraryFiles = deletePaths

  const createLibraryFolder = useCallback(async () => {
    const folderName = newLibraryFolderName.trim()
    if (!folderName) return
    try {
      await requestJson('/api/library/folder', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ folder_name: folderName }),
      })
      setNewLibraryFolderName('')
      await fetchDiagnostics()
    } catch (err) {
      toast.error('No se pudo crear la carpeta: ' + err.message)
    }
  }, [newLibraryFolderName, fetchDiagnostics])

  const renameLibraryFolder = useCallback(async (folderName, newName) => {
    const name = newName.trim()
    if (!name || name === folderName) return
    try {
      const data = await requestJson('/api/library/folder/rename', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ folder_name: folderName, new_name: name }),
      })
      emitFolderMoved(cleanFolder(folderName.replace(/\\/g, '/')), data?.folder || cleanFolder(name.replace(/\\/g, '/')))
      await fetchDiagnostics()
    } catch (err) {
      toast.error('No se pudo renombrar la playlist: ' + err.message)
    }
  }, [fetchDiagnostics])

  const deleteLibraryFolder = useCallback(async (folderName, hasContent = false) => {
    const message = hasContent
      ? `¿Eliminar la playlist «${folderName}» y todas las canciones y subcarpetas dentro? Irán a la Papelera de reciclaje.`
      : `¿Eliminar la playlist vacía «${folderName}»?`
    if (!await confirm(message, { title: 'Eliminar playlist', confirmLabel: 'Eliminar' })) return
    try {
      await requestJson('/api/library/folder/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ folder_name: folderName, recursive: hasContent }),
      })
      await fetchDiagnostics()
    } catch (err) {
      toast.error('No se pudo eliminar la playlist: ' + err.message)
    }
  }, [fetchDiagnostics])

  return {
    newLibraryFolderName,
    setNewLibraryFolderName,
    dragOverLibraryFolder,
    setDragOverLibraryFolder,
    deleteItem,
    cleanupAll,
    cancelTransfer,
    saveTemporaryPreviewToLibrary,
    moveLibraryFile,
    moveLibraryFiles,
    deleteLibraryFiles,
    renameLibraryFile,
    createLibraryFolder,
    renameLibraryFolder,
    deleteLibraryFolder,
  }
}
