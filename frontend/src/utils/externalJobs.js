import { useSyncExternalStore } from 'react'
import { request } from '../api/client'
import { activity } from './activity'

/**
 * Descargas de YouTube/SoundCloud: corren en el backend como trabajos en segundo
 * plano. Este almacén global consulta su progreso, así que siguen visibles (en la
 * sección y en el menú de actividad) aunque cambies de pestaña o recargues.
 */
const POLL_MS = 1000
const SOURCE_LABELS = { youtube: 'YouTube', soundcloud: 'SoundCloud' }

let jobs = []
let timer = null
let loaded = false
const listeners = new Set()
const finishListeners = new Set()
// Trabajos cuyo final ya se avisó (o que ya habían terminado al abrir la app).
const announced = new Set()

const isActive = (job) => job.status === 'queued' || job.status === 'running'

function emit() {
  listeners.forEach((listener) => listener())
}

function announce(job) {
  const source = SOURCE_LABELS[job.source] || job.source
  if (job.status === 'done') {
    const where = job.folder ? `guardado en «${job.folder}»` : 'en temporales'
    activity.notify(`${source}: «${job.title}» ${where}`, { type: 'success' })
  } else if (job.status === 'error') {
    activity.notify(`${source}: falló «${job.title}» — ${job.error || 'error desconocido'}`, { type: 'error' })
  } else if (job.status === 'cancelled') {
    activity.notify(`${source}: cancelada «${job.title}»`, { type: 'info' })
  }
  finishListeners.forEach((listener) => listener(job))
}

function schedule() {
  clearTimeout(timer)
  timer = jobs.some(isActive) ? setTimeout(refresh, POLL_MS) : null
}

async function refresh() {
  try {
    const res = await request('/api/external/jobs')
    const data = await res.json()
    if (Array.isArray(data.jobs)) {
      const firstLoad = !loaded
      loaded = true
      jobs = data.jobs
      for (const job of jobs) {
        if (isActive(job) || announced.has(job.id)) continue
        announced.add(job.id)
        if (!firstLoad) announce(job)
      }
      emit()
    }
  } catch {
    // backend caído un momento: se reintenta en el próximo ciclo
  }
  schedule()
}

export const externalJobs = {
  async start(source, url, { folder = '', title = '' } = {}) {
    const res = await request(`/api/${source}/download`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url, folder, title }),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok || !data.job) throw new Error(data.error || `Error ${res.status}`)
    jobs = [...jobs.filter((job) => job.id !== data.job.id), data.job]
    emit()
    schedule()
    return data.job
  },
  async cancel(id) {
    await request(`/api/external/jobs/${id}/cancel`, { method: 'POST' }).catch(() => {})
    refresh()
  },
  /** Avisa cuando un trabajo termina (bien, con error o cancelado). */
  onFinished(listener) {
    finishListeners.add(listener)
    return () => finishListeners.delete(listener)
  },
  refresh,
}

function subscribe(listener) {
  listeners.add(listener)
  if (!loaded && !timer) refresh()
  return () => listeners.delete(listener)
}

const getSnapshot = () => jobs

export function useExternalJobs() {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

export const isExternalJobActive = isActive
