import { createElement, useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'react-toastify'
import { apiUrl, request } from '../api/client'
import { trackIdentity } from '../utils/spotify'
import { splitPath, transferFailureReason } from '../utils/resultFormat'
import { scrollToTrack } from '../utils/trackNavigation'
import ToastAction from '../components/ToastAction'

/** Toast de descarga terminada con botón para ir a la tarjeta de la canción. */
const completedToast = (i, filename) => ({
  render: createElement(ToastAction, {
    message: `Descarga terminada: «${splitPath(filename).base}»`,
    actionLabel: 'Ir a la canción',
    onAction: () => scrollToTrack(i),
  }),
  type: 'success',
  isLoading: false,
  autoClose: 7000,
})

const DEFAULT_MAX_CONCURRENT = 4
const MAX_CONCURRENT_LIMIT = 8
const STATUS_POLL_MS = 2000
// Si el usuario remoto no empieza a enviar en este tiempo (cola remota, sin
// conexión…), se cancela y se prueba la siguiente fuente.
const QUEUE_TIMEOUT_MS = 60_000
// Si una descarga ya empezada deja de avanzar este tiempo, también.
const STALL_TIMEOUT_MS = 45_000

// Estados de slskd: "Queued, Remotely", "Initializing", "InProgress",
// "Completed, Succeeded", "Completed, Errored", "Completed, TimedOut"…
const isQueuedState = (state) => !state || ['queued', 'initializing', 'requested', 'connecting', 'unknown'].some((word) => state.includes(word))
const isFailedState = (state) => ['errored', 'rejected', 'timedout', 'failed', 'aborted'].some((word) => state.includes(word)) || state === 'error'
// Terminada en slskd pero el backend aún no la movió: margen antes de darla por buena sin ruta.
const MOVE_GRACE_MS = 30_000

export function useDownloads({ tracks, outputFolderName, playlistKey, maxConcurrent = DEFAULT_MAX_CONCURRENT, fetchDiagnostics, collapseTrackResults }) {
  const [downloads, setDownloads] = useState({})
  const downloadTimers = useRef({})
  const downloadToastIds = useRef({})
  const downloadTaskSequence = useRef(0)
  const pendingDownloads = useRef([])
  const activeDownloadIds = useRef(new Set())
  const pumpDownloadsRef = useRef(() => {})
  // Descarga masiva: un único aviso de progreso en vez de uno por canción.
  const bulkRef = useRef(null)

  useEffect(() => {
    const timers = downloadTimers.current
    const pending = pendingDownloads.current
    const active = activeDownloadIds.current
    return () => {
      Object.values(timers).forEach(clearInterval)
      pending.length = 0
      active.clear()
    }
  }, [])

  const stopDownloadTimer = useCallback((taskId) => {
    if (downloadTimers.current[taskId]) {
      clearInterval(downloadTimers.current[taskId])
      delete downloadTimers.current[taskId]
    }
  }, [])

  const getTrackDownloads = useCallback((i) => {
    const value = downloads[i]
    if (Array.isArray(value)) return value
    return value ? [value] : []
  }, [downloads])

  const updateDownloadTask = useCallback((i, taskId, patch) =>
    setDownloads((prev) => {
      const current = Array.isArray(prev[i]) ? prev[i] : prev[i] ? [prev[i]] : []
      return {
        ...prev,
        [i]: current.map((task) => task.id === taskId ? { ...task, ...patch } : task),
      }
    })
  , [])

  const finishDownload = useCallback((taskId) => {
    stopDownloadTimer(taskId)
    activeDownloadIds.current.delete(taskId)
    pumpDownloadsRef.current()
  }, [stopDownloadTimer])

  const renderBulkToast = useCallback(() => {
    const bulk = bulkRef.current
    if (!bulk) return
    const finished = bulk.ok + bulk.failed
    const failedNote = bulk.failed ? ` · ${bulk.failed} sin fuente` : ''
    if (finished < bulk.total) {
      toast.update(bulk.toastId, { render: `Descargando ${finished}/${bulk.total}${failedNote}…` })
      return
    }
    toast.update(bulk.toastId, {
      render: `Descargas terminadas: ${bulk.ok} descargada(s)${failedNote}.${bulk.ok ? ' Revísalas arriba.' : ''}`,
      type: bulk.failed && !bulk.ok ? 'error' : 'success',
      isLoading: false,
      autoClose: 6000,
    })
    bulkRef.current = null
  }, [])

  // Una canción de la descarga masiva terminó (bien, o sin más fuentes que probar).
  const bulkTrackDone = useCallback((trackIndex, ok) => {
    const bulk = bulkRef.current
    // pending: índice de pista -> descargas de la tanda que le quedan (puede haber varias por pista).
    const left = bulk?.pending.get(trackIndex) || 0
    if (!left) return
    if (left > 1) bulk.pending.set(trackIndex, left - 1)
    else bulk.pending.delete(trackIndex)
    if (ok) bulk.ok += 1
    else bulk.failed += 1
    renderBulkToast()
  }, [renderBulkToast])

  const addTask = useCallback((i, res, folderName, meta, { front = false } = {}) => {
    const taskId = `${i}-${downloadTaskSequence.current++}`
    const task = {
      id: taskId,
      username: res.username,
      filename: res.filename,
      size: res.size,
      folder_name: folderName,
      state: 'encolando',
      percent: 0,
      path: null,
      error: null,
      attempt: meta.attempt || 1,
    }
    setDownloads((prev) => {
      const current = Array.isArray(prev[i]) ? prev[i] : prev[i] ? [prev[i]] : []
      return { ...prev, [i]: [...current, task] }
    })
    const entry = { index: i, result: res, taskId, folderName, meta }
    if (front) pendingDownloads.current.unshift(entry)
    else pendingDownloads.current.push(entry)
    pumpDownloadsRef.current()
  }, [])

  // Fallo de una fuente: probar la siguiente si queda alguna; si no, dar la canción por fallida.
  const failOver = useCallback((i, taskId, meta, state, error, toastId) => {
    const [next, ...rest] = meta.alternates || []
    if (next) {
      updateDownloadTask(i, taskId, { state: 'reintentando', error })
      if (toastId) toast.update(toastId, { render: `${error} · probando otra fuente`, type: 'info', isLoading: false, autoClose: 3000 })
      finishDownload(taskId)
      addTask(i, next, meta.folderName, { ...meta, alternates: rest, attempt: (meta.attempt || 1) + 1 }, { front: true })
      return
    }
    updateDownloadTask(i, taskId, { state, error })
    if (toastId) {
      toast.update(toastId, {
        render: error,
        type: state === 'error' ? 'error' : 'info',
        isLoading: false,
        autoClose: 5000,
      })
    }
    finishDownload(taskId)
    if (meta.bulk) bulkTrackDone(i, false)
  }, [updateDownloadTask, finishDownload, addTask, bulkTrackDone])

  const cancelRemote = (res) => request('/api/cancel', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: res.username, filename: res.filename }),
  }).catch(() => {})

  const startDownload = useCallback(async (i, res, taskId, downloadFolderName, meta) => {
    const toastId = meta.bulk ? null : toast.loading(`Descargando «${splitPath(res.filename).base}»`)
    if (toastId) downloadToastIds.current[taskId] = toastId
    const dropToast = () => { delete downloadToastIds.current[taskId] }
    try {
      const r = await request('/api/download', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: res.username,
          filename: res.filename,
          size: res.size,
          bitrate: res.bitrate,
          folder_name: downloadFolderName,
          playlist_key: playlistKey,
          track_key: trackIdentity(tracks[i]),
          track_name: tracks[i]?.track_name,
          artists: tracks[i]?.artists,
          cover_url: tracks[i]?.cover_url,
        }),
      })
      const data = await r.json()
      if (!r.ok || data.error) {
        const error = data.error || `HTTP ${r.status}`
        const state = data.status === 'offline' ? 'offline' : data.status === 'unavailable' ? 'no_disponible' : 'error'
        const message = state === 'offline' ? `Usuario offline: ${res.username}` : state === 'no_disponible' ? `Usuario no disponible: ${res.username}` : `Error de descarga: ${error}`
        dropToast()
        failOver(i, taskId, meta, state, message, toastId)
        return
      }
      updateDownloadTask(i, taskId, { state: 'descargando' })
      const startedAt = Date.now()
      let lastBytes = -1
      let lastProgressAt = Date.now()
      let checking = false
      let succeededAt = 0
      downloadTimers.current[taskId] = setInterval(async () => {
        if (checking) return
        checking = true
        try {
          const st = await request(
            `/api/download/status?username=${encodeURIComponent(res.username)}&filename=${encodeURIComponent(res.filename)}&folder_name=${encodeURIComponent(downloadFolderName)}`
          )
          const d = await st.json()
          if (!downloadTimers.current[taskId]) return // cancelada mientras tanto
          const downloadState = String(d.state || '').toLowerCase()
          const percentComplete = Number(d.percentComplete || 0)
          const isCancelled = downloadState.includes('cancelled') || downloadState.includes('canceled')
          const isOffline = String(d.error || d.state || '').toLowerCase().includes('offline')
          const isFailed = isFailedState(downloadState)
          const isSucceeded = !isCancelled && !isOffline && !isFailed && (
            downloadState.includes('succeeded') || downloadState === 'completed' || percentComplete >= 100
          )
          if (d.path) {
            updateDownloadTask(i, taskId, {
              state: 'completado',
              path: d.path,
              coverUrl: apiUrl(`/api/library/cover?path=${encodeURIComponent(d.path)}`),
              percent: 100,
            })
            collapseTrackResults(i)
            if (toastId) toast.update(toastId, completedToast(i, res.filename))
            dropToast()
            fetchDiagnostics()
            finishDownload(taskId)
            if (meta.bulk) bulkTrackDone(i, true)
            return
          }
          if (isSucceeded) {
            // Terminada en slskd; el backend la mueve en la próxima consulta.
            succeededAt = succeededAt || Date.now()
            if (Date.now() - succeededAt > MOVE_GRACE_MS) {
              updateDownloadTask(i, taskId, { state: 'completado', percent: 100 })
              if (toastId) toast.update(toastId, completedToast(i, res.filename))
              dropToast()
              fetchDiagnostics()
              finishDownload(taskId)
              if (meta.bulk) bulkTrackDone(i, true)
            }
            return
          }
          if (isCancelled || isOffline || isFailed) {
            const message = isCancelled ? `Descarga cancelada: ${res.filename}` : isOffline ? `Usuario offline: ${res.username}` : transferFailureReason({ transferState: d.state, exception: d.exception || d.error, username: res.username, userStatus: d.userStatus })
            dropToast()
            if (isCancelled) {
              updateDownloadTask(i, taskId, { state: 'cancelado', error: message })
              if (toastId) toast.update(toastId, { render: message, type: 'info', isLoading: false, autoClose: 4000 })
              finishDownload(taskId)
              if (meta.bulk) bulkTrackDone(i, false)
            } else {
              failOver(i, taskId, meta, isOffline ? 'offline' : 'error', message, toastId)
            }
            return
          }
          // Sin respuesta: en cola demasiado tiempo, o empezada pero parada.
          const bytes = Number(d.bytesTransferred || 0)
          if (bytes > lastBytes) {
            lastBytes = bytes
            lastProgressAt = Date.now()
          }
          const queued = bytes === 0 && isQueuedState(downloadState)
          const timedOut = queued
            ? Date.now() - startedAt > QUEUE_TIMEOUT_MS
            : Date.now() - lastProgressAt > STALL_TIMEOUT_MS
          if (timedOut) {
            stopDownloadTimer(taskId)
            cancelRemote(res)
            dropToast()
            failOver(i, taskId, meta, 'timeout', queued ? `Sin respuesta de ${res.username}` : `Descarga parada (${res.username})`, toastId)
            return
          }
          updateDownloadTask(i, taskId, { percent: percentComplete, queued })
        } catch {
          // error de red puntual: se reintenta en el siguiente ciclo
        } finally {
          checking = false
        }
      }, STATUS_POLL_MS)
    } catch (err) {
      dropToast()
      failOver(i, taskId, meta, 'error', `Error de descarga: ${err.message}`, toastId)
    }
  }, [tracks, playlistKey, fetchDiagnostics, collapseTrackResults, updateDownloadTask, finishDownload, failOver, stopDownloadTimer, bulkTrackDone])

  const pumpDownloads = useCallback(() => {
    const limit = Math.max(1, Math.min(MAX_CONCURRENT_LIMIT, Number(maxConcurrent) || DEFAULT_MAX_CONCURRENT))
    while (activeDownloadIds.current.size < limit && pendingDownloads.current.length > 0) {
      const next = pendingDownloads.current.shift()
      if (!next) break
      activeDownloadIds.current.add(next.taskId)
      startDownload(next.index, next.result, next.taskId, next.folderName, next.meta)
    }
  }, [maxConcurrent, startDownload])

  useEffect(() => {
    pumpDownloadsRef.current = pumpDownloads
    pumpDownloads()
  }, [pumpDownloads])

  /**
   * Encola la descarga de una pista.
   * opts.folderName: carpeta de la biblioteca (por defecto outputFolderName).
   * opts.alternates: otros resultados a probar si este falla o no responde.
   */
  const enqueueDownload = useCallback((i, res, opts = {}) => {
    if (!res) return
    const folderName = (opts.folderName ?? outputFolderName).trim()
    addTask(i, res, folderName, { folderName, alternates: opts.alternates || [], bulk: Boolean(opts.bulk) })
  }, [outputFolderName, addTask])

  /** Descarga masiva: items = [{ index, result, alternates }]. */
  const enqueueBulk = useCallback((items, folderName) => {
    if (items.length === 0) return
    if (bulkRef.current) {
      // Ya hay una en curso: se suman a la misma cuenta.
      items.forEach(({ index }) => bulkRef.current.pending.set(index, (bulkRef.current.pending.get(index) || 0) + 1))
      bulkRef.current.total += items.length
    } else {
      bulkRef.current = {
        total: items.length,
        ok: 0,
        failed: 0,
        pending: items.reduce((map, { index }) => map.set(index, (map.get(index) || 0) + 1), new Map()),
        toastId: toast.loading(`Descargando 0/${items.length}…`),
      }
    }
    items.forEach(({ index, result, alternates }) => enqueueDownload(index, result, { folderName, alternates, bulk: true }))
    renderBulkToast()
  }, [enqueueDownload, renderBulkToast])

  const cancelTrackDownload = useCallback(async (taskId) => {
    const task = Object.values(downloads).flatMap((value) => Array.isArray(value) ? value : value ? [value] : []).find((item) => item.id === taskId)
    if (!task) return
    const trackIndex = Number(taskId.split('-')[0])
    const queuedIndex = pendingDownloads.current.findIndex((item) => item.taskId === taskId)
    const queuedEntry = queuedIndex >= 0 ? pendingDownloads.current.splice(queuedIndex, 1)[0] : null
    const wasActive = activeDownloadIds.current.has(taskId)
    stopDownloadTimer(taskId)
    updateDownloadTask(trackIndex, taskId, { state: 'cancelado', error: 'Cancelado por el usuario' })
    const downloadToastId = downloadToastIds.current[taskId]
    if (downloadToastId) {
      toast.update(downloadToastId, { render: `Cancelando descarga: ${task.filename}`, type: 'info', isLoading: false, autoClose: 2500 })
      delete downloadToastIds.current[taskId]
    }
    bulkTrackDone(trackIndex, false)
    if (!wasActive) {
      if (queuedEntry) pumpDownloadsRef.current()
      return
    }
    try {
      const response = await request('/api/cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: task.username, filename: task.filename }),
      })
      if (!response.ok) throw new Error(`slskd ${response.status}`)
      toast.success(`Descarga cancelada: ${task.filename}`)
    } catch (err) {
      toast.error(`No se pudo cancelar la descarga: ${err.message}`)
    } finally {
      finishDownload(taskId)
    }
  }, [downloads, stopDownloadTimer, updateDownloadTask, finishDownload, bulkTrackDone])

  const resetDownloads = useCallback(() => {
    Object.values(downloadTimers.current).forEach(clearInterval)
    downloadTimers.current = {}
    pendingDownloads.current = []
    activeDownloadIds.current.clear()
    if (bulkRef.current) toast.dismiss(bulkRef.current.toastId)
    bulkRef.current = null
    setDownloads({})
  }, [])

  return { downloads, enqueueDownload, enqueueBulk, cancelTrackDownload, getTrackDownloads, resetDownloads, updateDownloadTask }
}
