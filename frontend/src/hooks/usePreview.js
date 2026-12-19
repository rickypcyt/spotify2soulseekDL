import { createElement, useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'react-toastify'
import { request, requestJson } from '../api/client'
import { trackIdentity } from '../utils/spotify'
import { formatElapsed, previewStatusLabel, splitPath, transferFailureReason, transferPhase } from '../utils/resultFormat'
import { scrollToTrack } from '../utils/trackNavigation'
import ToastAction from '../components/ToastAction'

function previewKey(username, filename) {
  return `${username}|${filename}`
}

const POLL_INTERVAL_MS = 2000
// Cuánto se espera en cada fase antes de rendirse (y cancelar en slskd):
// descargando sin recibir bytes,
const STALL_TIMEOUT_MS = 45_000
// pidiendo el archivo o conectando con el otro usuario,
const CONNECT_TIMEOUT_MS = 60_000
// en su cola sin avanzar de puesto (si avanza, se sigue esperando),
const QUEUE_IDLE_TIMEOUT_MS = 2 * 60_000
// en su cola en total, aunque avance,
const QUEUE_MAX_MS = 10 * 60_000
// y en la cola de tu propio slskd (está ocupado con otras descargas).
const LOCAL_QUEUE_MAX_MS = 5 * 60_000
// slskd devuelve estados compuestos ("Completed, Rejected", "Completed, TimedOut"...).
const FAILED_STATE_WORDS = ['rejected', 'timedout', 'errored', 'error', 'cancelled', 'canceled', 'failed', 'aborted']

function isFailedTransferState(state) {
  const s = String(state || '').toLowerCase()
  if (FAILED_STATE_WORDS.some((word) => s.includes(word))) return true
  // "Completed" sin "Succeeded" también es un final fallido.
  return s.includes('completed') && !s.includes('succeeded')
}

export function usePreview({ tracks, outputFolderName, playlistKey, fetchDiagnostics, onSavedToLibrary }) {
  const [previews, setPreviews] = useState({})
  const previewTimers = useRef({})
  const previewFolders = useRef({})

  const stopPreviewTimer = useCallback((key) => {
    if (previewTimers.current[key]) {
      clearInterval(previewTimers.current[key])
      delete previewTimers.current[key]
    }
  }, [])

  // Limpiar todos los intervalos al desmontar (y en recargas HMR).
  useEffect(() => {
    const timers = previewTimers.current
    return () => {
      Object.values(timers).forEach(clearInterval)
      Object.keys(timers).forEach((key) => delete timers[key])
    }
  }, [])

  // ---- toasts: en proceso → terminada (con «Ir a la canción») o fallida ----
  const toastIds = useRef({})
  const tracksRef = useRef(tracks)
  useEffect(() => {
    tracksRef.current = tracks
  }, [tracks])
  const trackIndexOf = (key) => (key ? tracksRef.current.findIndex((track) => trackIdentity(track) === key) : -1)
  const previewName = (preview) => `«${preview.trackName || splitPath(preview.filename).base}»`

  useEffect(() => {
    const ids = toastIds.current
    Object.entries(previews).forEach(([key, preview]) => {
      const id = ids[key]
      if (['encolando', 'descargando'].includes(preview.state)) {
        const render = `${previewName(preview)} · ${previewStatusLabel(preview)}`
        if (id) toast.update(id, { render })
        else ids[key] = toast.loading(render)
        return
      }
      if (!id) return
      delete ids[key]
      if (preview.state === 'completado') {
        const index = trackIndexOf(preview.ownerKey ?? preview.trackKey)
        toast.update(id, {
          render: index >= 0
            ? createElement(ToastAction, {
              message: `Descarga terminada: ${previewName(preview)}`,
              actionLabel: 'Ir a la canción',
              onAction: () => scrollToTrack(index),
            })
            : `Descarga terminada: ${previewName(preview)}`,
          type: 'success',
          isLoading: false,
          autoClose: 7000,
        })
      } else {
        toast.update(id, {
          render: `No se pudo descargar ${previewName(preview)}: ${preview.error || preview.state}`,
          type: preview.state === 'error' ? 'error' : 'warning',
          isLoading: false,
          autoClose: 8000,
        })
      }
    })
    // Previews quitadas (canceladas o descartadas): fuera su toast.
    Object.keys(ids).forEach((key) => {
      if (!previews[key]) {
        toast.dismiss(ids[key])
        delete ids[key]
      }
    })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previews])

  const updatePreview = useCallback((key, preview) => {
    setPreviews((current) => ({ ...current, [key]: preview }))
  }, [])

  const cancelPreview = useCallback(async (res) => {
    const key = previewKey(res.username, res.filename)
    stopPreviewTimer(key)
    setPreviews((current) => {
      const next = { ...current }
      delete next[key]
      return next
    })
    try {
      await request('/api/cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: res.username, filename: res.filename }),
      })
    } catch {}
  }, [stopPreviewTimer])

  const savePreviewToLibrary = useCallback(async (preview, folderName = '') => {
    if (!preview?.path || preview.savedPath) return
    const key = previewKey(preview.username, preview.filename)
    const targetFolder = folderName.trim() || previewFolders.current[key]?.trim() || outputFolderName.trim()
    if (!targetFolder) {
      toast.info('Elige una carpeta de playlist para guardar el preview')
      return
    }
    try {
      const data = await requestJson('/api/preview/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          path: preview.path,
          folder_name: targetFolder,
          playlist_key: playlistKey,
          track_key: preview.trackKey,
          track_name: preview.trackName,
          artists: preview.artists,
          cover_url: preview.coverUrl,
          // Origen en Soulseek: se guarda para descubrir música en esa carpeta después.
          username: preview.username,
          remote_filename: preview.filename,
          size: preview.size,
          bitrate: preview.bitrate,
        }),
      })
      updatePreview(key, { ...preview, savedPath: data.path })
      // La preview era de la propia canción: ya está en la biblioteca.
      if (preview.trackKey) onSavedToLibrary?.(preview.trackKey)
      fetchDiagnostics()
      const index = preview.trackKey ? trackIndexOf(preview.trackKey) : -1
      const message = `Guardada en la biblioteca: ${previewName(preview)}`
      toast.success(index >= 0
        ? createElement(ToastAction, { message, actionLabel: 'Ver en Descargadas', onAction: () => scrollToTrack(index) })
        : message)
    } catch (err) {
      toast.error('No se pudo guardar el preview: ' + err.message)
    }
  }, [outputFolderName, playlistKey, fetchDiagnostics, updatePreview, onSavedToLibrary])

  const discardActivePreview = useCallback(async (preview) => {
    if (!preview?.path || preview.savedPath) return
    const key = previewKey(preview.username, preview.filename)
    try {
      await requestJson('/api/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: preview.path, dir: 'previews' }),
      })
      await fetchDiagnostics()
      stopPreviewTimer(key)
      setPreviews((current) => {
        const next = { ...current }
        delete next[key]
        return next
      })
      toast.success('Preview descartado y eliminado')
    } catch (err) {
      toast.error('No se pudo descartar el preview: ' + err.message)
    }
  }, [fetchDiagnostics, stopPreviewTimer])

  // ownerIndex: tarjeta desde la que se lanzó (también para otros archivos de su carpeta).
  const startPreview = useCallback(async (res, trackIndex, folderName = '', ownerIndex = trackIndex) => {
    const key = previewKey(res.username, res.filename)
    const existing = previews[key]
    if (existing && !existing.error && existing.state !== 'completado') return
    stopPreviewTimer(key)
    previewFolders.current[key] = folderName.trim()
    const base = {
      username: res.username,
      filename: res.filename,
      trackKey: tracks[trackIndex] ? trackIdentity(tracks[trackIndex]) : undefined,
      ownerKey: tracks[ownerIndex] ? trackIdentity(tracks[ownerIndex]) : undefined,
      trackName: tracks[trackIndex]?.track_name,
      artists: tracks[trackIndex]?.artists,
      coverUrl: tracks[trackIndex]?.cover_url,
      size: res.size,
      bitrate: res.bitrate,
    }
    updatePreview(key, {
      ...base,
      state: 'encolando',
      transferState: 'queued',
      percent: 0,
      path: null,
      error: null,
    })
    try {
      const r = await request('/api/preview_audio', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: res.username, filename: res.filename, size: res.size }),
      })
      const data = await r.json()
      if (data.error) {
        updatePreview(key, {
          ...base,
          state: data.status === 'offline' ? 'offline' : data.status === 'unavailable' ? 'no_disponible' : 'error',
          percent: 0,
          path: null,
          error: data.error,
        })
        return
      }
      updatePreview(key, {
        ...base,
        state: 'descargando',
        transferState: 'starting',
        percent: 0,
        path: null,
        error: null,
      })
      stopPreviewTimer(key)
      const cancelRemote = () => request('/api/cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: res.username, filename: res.filename }),
      }).catch(() => {})
      const queuedAt = Date.now()
      let phase = 'unknown'
      let phaseSince = Date.now()
      let lastProgressAt = Date.now() // último byte recibido o puesto ganado en la cola
      let lastBytes = -1
      let bestPlace = null
      let lastAdvanceAt = 0
      let inFlight = false
      const giveUp = (details, reason) => {
        stopPreviewTimer(key)
        cancelRemote()
        updatePreview(key, { ...base, ...details, state: 'error', path: null, error: reason })
      }
      previewTimers.current[key] = setInterval(async () => {
        if (inFlight) return
        inFlight = true
        try {
          const st = await request(`/api/preview/status?username=${encodeURIComponent(res.username)}&filename=${encodeURIComponent(res.filename)}`)
          const d = await st.json()
          if (!previewTimers.current[key]) return
          const now = Date.now()
          const percent = d.percentComplete ?? 0
          const transferState = String(d.state || 'Unknown')
          const transferSpeed = Number(d.currentSpeed || d.averageSpeed || 0)
          const bytesRemaining = Number(d.bytesRemaining || 0)
          const bytes = Number(d.bytesTransferred || 0)
          const userStatus = d.userStatus || null
          const nextPhase = transferPhase(transferState)
          if (nextPhase !== phase) {
            phase = nextPhase
            phaseSince = now
            lastProgressAt = now
          }
          if (bytes > lastBytes) {
            if (lastBytes >= 0) lastProgressAt = now
            lastBytes = bytes
          }
          const place = Number.isInteger(d.placeInQueue) ? d.placeInQueue : null
          if (place !== null && (bestPlace === null || place < bestPlace)) {
            if (bestPlace !== null) {
              lastAdvanceAt = now
              lastProgressAt = now
            }
            bestPlace = place
          }
          const details = {
            transferState, percent, bytesRemaining, transferSpeed, userStatus,
            placeInQueue: place,
            queueAdvancing: phase === 'remote-queue' && now - lastAdvanceAt < 60_000,
            waitingSince: phaseSince,
          }
          const failureText = transferFailureReason({ transferState, exception: d.exception || d.error, username: res.username, userStatus })
          const isOffline = transferState.toLowerCase().includes('offline') || String(d.error || '').toLowerCase().includes('offline')
          const waiting = ['remote-queue', 'local-queue', 'requested', 'connecting'].includes(phase)
          if (d.path) {
            stopPreviewTimer(key)
            updatePreview(key, { ...base, ...details, state: 'completado', path: d.path, error: null })
          } else if (isOffline || isFailedTransferState(transferState)) {
            stopPreviewTimer(key)
            updatePreview(key, { ...base, ...details, state: isOffline ? 'offline' : 'error', path: null, error: failureText })
          } else if (waiting && userStatus === 'Offline') {
            giveUp(details, `${res.username} se desconectó mientras esperabas`)
          } else if (phase === 'local-queue' && now - phaseSince > LOCAL_QUEUE_MAX_MS) {
            giveUp(details, `Tu programa estuvo ocupado ${formatElapsed(phaseSince)} con otras descargas; inténtalo cuando acaben`)
          } else if (phase === 'remote-queue' && now - lastProgressAt > QUEUE_IDLE_TIMEOUT_MS) {
            giveUp(details, bestPlace === null
              ? `${res.username} no te dio turno en ${formatElapsed(phaseSince)} y no informa de su cola`
              : `La cola de ${res.username} no avanzó en ${formatElapsed(lastProgressAt)} (seguías en el puesto ${bestPlace})`)
          } else if (phase === 'remote-queue' && now - queuedAt > QUEUE_MAX_MS) {
            giveUp(details, `Demasiada espera en la cola de ${res.username} (${formatElapsed(queuedAt)}${bestPlace !== null ? `, puesto ${bestPlace}` : ''})`)
          } else if ((phase === 'requested' || phase === 'connecting') && now - phaseSince > CONNECT_TIMEOUT_MS) {
            giveUp(details, phase === 'requested'
              ? `${res.username} no respondió a la petición en ${formatElapsed(phaseSince)}`
              : `No se pudo conectar con ${res.username} en ${formatElapsed(phaseSince)}: puede que alguno de los dos tenga el puerto cerrado`)
          } else if (!waiting && now - lastProgressAt > STALL_TIMEOUT_MS) {
            giveUp(details, phase === 'downloading'
              ? `La descarga se paró al ${Math.round(percent)}%: ${res.username} dejó de enviar datos`
              : `slskd no informa del estado (${transferState}) desde hace ${formatElapsed(lastProgressAt)}`)
          } else {
            updatePreview(key, { ...base, ...details, state: 'descargando', path: null, error: null })
          }
        } catch {
          // ignorar errores puntuales de red
        } finally {
          inFlight = false
        }
      }, POLL_INTERVAL_MS)
    } catch (err) {
      updatePreview(key, { ...base, state: 'error', path: null, error: err.message })
    }
  }, [previews, tracks, stopPreviewTimer, updatePreview])

  return {
    previews,
    startPreview,
    cancelPreview,
    savePreviewToLibrary,
    discardActivePreview,
    stopPreviewTimer,
  }
}
