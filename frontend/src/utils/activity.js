import { useSyncExternalStore } from 'react'

/**
 * Registro global de actividad (descargas, previews, búsquedas). Sustituye a
 * los toasts de progreso: el menú de estado del navbar lo muestra siempre.
 *
 * API parecida a la de react-toastify para cambiar poco código:
 *   const id = activity.loading('Descargando «x»', { kind: 'download' })
 *   activity.update(id, { render, type: 'success' | 'error' | 'info' | 'warning', action })
 *   activity.dismiss(id)
 */
const MAX_RECENT = 12

let items = []
let sequence = 0
const listeners = new Set()

function emit() {
  listeners.forEach((listener) => listener())
}

function textOf(render) {
  return typeof render === 'string' ? render : String(render ?? '')
}

export const activity = {
  loading(render, { kind = 'download' } = {}) {
    const id = `act-${++sequence}`
    items = [{ id, kind, text: textOf(render), status: 'running', at: Date.now() }, ...items]
    emit()
    return id
  },
  update(id, { render, type, isLoading, action, kind } = {}) {
    let changed = false
    items = items.map((item) => {
      if (item.id !== id) return item
      changed = true
      const finished = isLoading === false || (type && isLoading !== true)
      return {
        ...item,
        ...(render !== undefined ? { text: textOf(render) } : {}),
        ...(kind ? { kind } : {}),
        ...(action !== undefined ? { action } : {}),
        ...(finished ? { status: type || 'success', at: Date.now() } : {}),
      }
    })
    if (!changed) return
    // Solo se guardan las últimas terminadas.
    const running = items.filter((item) => item.status === 'running')
    const done = items.filter((item) => item.status !== 'running').sort((a, b) => b.at - a.at).slice(0, MAX_RECENT)
    items = [...running, ...done]
    emit()
  },
  /** Aviso ya terminado (sin fase «en curso»). */
  notify(render, { type = 'info', kind = 'download', action } = {}) {
    const id = activity.loading(render, { kind })
    activity.update(id, { type, isLoading: false, action })
    return id
  },
  dismiss(id) {
    const next = items.filter((item) => item.id !== id)
    if (next.length === items.length) return
    items = next
    emit()
  },
  clearFinished() {
    items = items.filter((item) => item.status === 'running')
    emit()
  },
}

function subscribe(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

const getSnapshot = () => items

export function useActivity() {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}
