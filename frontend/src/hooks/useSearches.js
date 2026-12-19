import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'react-toastify'
import { request, requestJson } from '../api/client'
import { getSpotifyTrackId } from '../utils/spotify'
import { saveSearchCache } from '../utils/storage'
import { activity } from '../utils/activity'

const SEARCH_POLL_INTERVAL_MS = 1500
// El backend ya limita las búsquedas simultáneas (espera a que haya hueco):
// aquí solo un respiro mínimo entre peticiones.
const SEARCH_QUEUE_DELAY_MS = 150
const CACHE_SAVE_DEBOUNCE_MS = 3000

const TERMINAL_STATUSES = new Set(['completed', 'complete', 'finished', 'failed', 'error', 'cancelled', 'canceled'])

// slskd da estados compuestos ("Completed, TimedOut"): basta con el prefijo.
const isSearchDone = (data) => {
  const status = String(data?.status || data?.state || '').toLowerCase()
  return Boolean(data?.isComplete) || TERMINAL_STATUSES.has(status) || status.startsWith('completed')
}

export function useSearches({ tracks, url, initialAutoSearchDone = false, initialSearches = [] }) {
  const [searches, setSearches] = useState(initialSearches)
  const [expandedSearches, setExpandedSearches] = useState(new Set())
  const [collapsedSearches, setCollapsedSearches] = useState(new Set())

  const searchesRef = useRef(searches)
  const searchPollInFlight = useRef(false)
  const searchQueueRef = useRef([])
  const searchRunningRef = useRef(false)
  // Progreso de "buscar todas": un único aviso al final en vez de uno por pista.
  const bulkRef = useRef(null)

  const bulkStep = useCallback((trackIndex, found) => {
    const bulk = bulkRef.current
    if (!bulk || !bulk.pending.has(trackIndex)) return
    bulk.pending.delete(trackIndex)
    if (found) bulk.found += 1
    if (bulk.pending.size === 0) {
      bulkRef.current = null
      const missing = bulk.total - bulk.found
      activity.update(bulk.activityId, {
        render: `Búsqueda terminada: ${bulk.found} de ${bulk.total} con resultados` +
          (missing ? ` · ${missing} sin resultados` : ''),
        type: bulk.found ? 'success' : 'warning',
        isLoading: false,
      })
    } else {
      activity.update(bulk.activityId, { render: `Buscando en Soulseek · ${bulk.total - bulk.pending.size}/${bulk.total}` })
    }
  }, [])

  // Sincronizar initialSearches cuando lleguen desde el bootstrap async.
  // useState(initialSearches) solo usa el valor en el primer render; si el
  // bootstrap completa después, necesitamos inyectar las búsquedas cacheadas.
  useEffect(() => {
    if (initialSearches.length > 0 && searchesRef.current.length === 0) {
      setSearches(initialSearches)
    }
  }, [initialSearches])

  // Cola de búsquedas: procesar una a la vez para no saturar slskd.
  const processSearchQueue = useCallback(async () => {
    if (searchRunningRef.current) return
    const next = searchQueueRef.current.shift()
    if (!next) return
    searchRunningRef.current = true
    try {
      await next.fn()
    } finally {
      searchRunningRef.current = false
      if (searchQueueRef.current.length > 0) {
        setTimeout(processSearchQueue, SEARCH_QUEUE_DELAY_MS)
      }
    }
  }, [])

  const enqueueSearch = useCallback((fn, { front = false } = {}) => {
    // front=true: la búsqueda manual salta al inicio de la cola, por delante
    // de una búsqueda masiva en curso.
    if (front) searchQueueRef.current.unshift({ fn })
    else searchQueueRef.current.push({ fn })
    processSearchQueue()
  }, [processSearchQueue])

  const makeSearchEntry = useCallback((i, overrides = {}) => ({
    searchId: null,
    trackIndex: i,
    trackKey: getSpotifyTrackId(tracks[i]?.spotify_url),
    resultsCount: 0,
    status: 'buscando',
    pollCount: 0,
    raw: null,
    ...overrides,
  }), [tracks])

  // Placeholder mientras el POST está en vuelo: el backend puede tardar
  // varios segundos (esperando el login de slskd) y sin esto el botón
  // parece no hacer nada.
  const setSearchPlaceholder = useCallback((i, query) => {
    setSearches((prev) => [
      ...prev.filter((s) => s.trackIndex !== i),
      makeSearchEntry(i, { query, pending: true }),
    ])
  }, [makeSearchEntry])

  const clearSearchPlaceholder = useCallback((i) => {
    setSearches((prev) => prev.filter((s) => !(s.trackIndex === i && s.pending)))
  }, [])

  // Buscar en Soulseek para una pista en particular
  const searchTrack = useCallback(async (i, query) => {
    const q = (query || '').trim()
    if (!q) {
      toast.error('Escribe una búsqueda primero')
      return
    }

    enqueueSearch(async () => {
      // Reemplazar búsqueda anterior de la misma pista
      setSearchPlaceholder(i, q)

      try {
        const r = await request('/api/search_soulseek', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ query: q }),
        })
        const data = await r.json()
        if (!r.ok) {
          clearSearchPlaceholder(i)
          toast.error(data.error || 'Error')
          return
        }
        setSearches((prev) => [
          ...prev.filter((s) => !(s.trackIndex === i && s.pending)),
          makeSearchEntry(i, {
            searchId: data.searchId,
            query: data.query,
            resultsCount: data.resultsCount,
            status: data.status || 'buscando',
          }),
        ])
      } catch (err) {
        clearSearchPlaceholder(i)
        toast.error('Error: ' + err.message)
      }
    }, { front: true })
  }, [enqueueSearch, makeSearchEntry, setSearchPlaceholder, clearSearchPlaceholder])

  // shouldSkip(track): pistas que no hace falta buscar (ya descargadas o ignoradas).
  const autoSearchAll = useCallback((shouldSkip) => {
    searchQueueRef.current = []
    const skip = typeof shouldSkip === 'function' ? shouldSkip : () => false
    const pending = new Set()
    let skippedDone = 0
    let skippedCached = 0
    let errorShown = false
    const reportError = (message) => {
      if (errorShown) return
      errorShown = true
      toast.error(message)
    }
    tracks.forEach((t, i) => {
      if (skip(t)) {
        skippedDone += 1
        return
      }
      // Ya buscada (en caché o terminada con resultados): no repetir.
      if (searchesRef.current.some((search) => search.trackIndex === i && (
        search.cached || (search.raw && isSearchDone(search.raw) && (search.resultsCount || 0) > 0)
      ))) {
        skippedCached += 1
        return
      }
      const q = (t.search_query || '').trim()
      if (!q) return
      pending.add(i)
      enqueueSearch(async () => {
        setSearchPlaceholder(i, q)
        try {
          const r = await request('/api/search_soulseek', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ query: q }),
          })
          const data = await r.json()
          if (!r.ok) {
            clearSearchPlaceholder(i)
            reportError(data.error || `Error ${r.status} al buscar`)
            bulkStep(i, false)
            return
          }
          setSearches((prev) => [
            ...prev.filter((s) => s.trackIndex !== i),
            makeSearchEntry(i, {
              searchId: data.searchId,
              query: data.query,
              resultsCount: data.resultsCount,
              status: data.status || 'buscando',
              bulk: true,
            }),
          ])
        } catch (err) {
          clearSearchPlaceholder(i)
          reportError('Error: ' + err.message)
          bulkStep(i, false)
        }
      })
    })
    const skippedNote = [
      skippedDone ? `${skippedDone} ya descargada(s)` : '',
      skippedCached ? `${skippedCached} ya buscada(s)` : '',
    ].filter(Boolean).join(' · ')
    if (pending.size > 0) {
      if (bulkRef.current) activity.dismiss(bulkRef.current.activityId)
      const activityId = activity.loading(`Buscando en Soulseek · 0/${pending.size}${skippedNote ? ` (se saltan ${skippedNote})` : ''}`, { kind: 'search' })
      bulkRef.current = { total: pending.size, found: 0, pending, activityId }
    } else {
      bulkRef.current = null
      toast.info(skippedNote ? `No hay nada que buscar: ${skippedNote}` : 'No hay pistas para buscar')
    }
  }, [tracks, enqueueSearch, makeSearchEntry, setSearchPlaceholder, clearSearchPlaceholder, bulkStep])

  // Keep a ref in sync so the polling loop always reads the latest searches.
  useEffect(() => {
    searchesRef.current = searches
  }, [searches])

  // Persist search cache when the playlist or its searches change.
  // Con debounce: durante una búsqueda masiva "searches" cambia cada segundo.
  useEffect(() => {
    if (!url || searches.length === 0) return undefined
    const timer = setTimeout(() => saveSearchCache(url, searches), CACHE_SAVE_DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [url, searches])

  // Keep one stable polling loop for all Soulseek searches.
  // Auto-reschedule: rápido cuando hay pendientes, lento en reposo.
  useEffect(() => {
    let cancelled = false
    let timer = null

    const poll = async () => {
      if (cancelled) return
      if (searchPollInFlight.current || searchesRef.current.length === 0) {
        timer = setTimeout(poll, SEARCH_POLL_INTERVAL_MS)
        return
      }
      searchPollInFlight.current = true
      const current = searchesRef.current
      const pendingSearches = current.filter(
        (s) => s.searchId && !s.raw?.isComplete && !TERMINAL_STATUSES.has(String(s.status || '').toLowerCase())
      )
      if (pendingSearches.length === 0) {
        searchPollInFlight.current = false
        // Sin pendientes: re-check ligero para detectar nuevas búsquedas.
        timer = setTimeout(poll, SEARCH_POLL_INTERVAL_MS * 4)
        return
      }
      const updates = {}
      try {
        await Promise.all(
          pendingSearches.map(async (s) => {
            try {
              // Mientras busca: solo el progreso (ligero). Los resultados, una vez al terminar.
              const light = await (await request(`/api/search_soulseek/${s.searchId}?light=1`)).json()
              if (!isSearchDone(light)) {
                const nextStatus = light.status || light.state || s.status
                // Sin cambios: no tocar el estado, así la tarjeta no se vuelve a pintar.
                if (nextStatus && nextStatus === s.status && (light.resultsCount || 0) === (s.resultsCount || 0) && s.raw) return
                updates[s.searchId] = {
                  ...s,
                  raw: { ...light, results: [] },
                  pollCount: (s.pollCount || 0) + 1,
                  resultsCount: light.resultsCount || 0,
                  status: nextStatus,
                }
                return
              }
              const r = await request(`/api/search_soulseek/${s.searchId}`)
              const data = await r.json()
              const results = data.results || []
              const nextStatus = 'completed'
              const count = data.resultsCount ?? results.length
              if (s.bulk) bulkStep(s.trackIndex, count > 0)
              else activity.notify(`Búsqueda: ${s.query} · ${count} resultado(s)`, { type: count ? 'success' : 'warning', kind: 'search' })
              updates[s.searchId] = {
                ...s,
                raw: { ...data, isComplete: true },
                pollCount: (s.pollCount || 0) + 1,
                resultsCount: count,
                status: nextStatus,
              }
            } catch {}
          })
        )
        if (Object.keys(updates).length > 0) {
          setSearches((prev) => prev.map((p) => (updates[p.searchId] ? updates[p.searchId] : p)))
        }
      } finally {
        searchPollInFlight.current = false
      }
      timer = setTimeout(poll, SEARCH_POLL_INTERVAL_MS)
    }

    timer = setTimeout(poll, SEARCH_POLL_INTERVAL_MS)
    return () => {
      cancelled = true
      if (timer) clearTimeout(timer)
    }
  }, [bulkStep])

  // Limpiar cola de búsquedas al desmontar.
  useEffect(() => {
    return () => {
      searchQueueRef.current = []
      searchRunningRef.current = false
    }
  }, [])

  const toggleExpandedSearch = useCallback((searchId) =>
    setExpandedSearches((prev) => {
      const next = new Set(prev)
      if (next.has(searchId)) next.delete(searchId)
      else next.add(searchId)
      return next
    })
  , [])

  const toggleCollapsedSearch = useCallback((searchId, isOpen) =>
    setCollapsedSearches((prev) => {
      const next = new Set(prev)
      if (isOpen) next.delete(searchId)
      else next.add(searchId)
      return next
    })
  , [])

  const collapseTrackResults = useCallback((trackIndex) => {
    const search = searchesRef.current.find((item) => item.trackIndex === trackIndex)
    if (!search?.searchId) return
    setCollapsedSearches((prev) => {
      if (prev.has(search.searchId)) return prev
      const next = new Set(prev)
      next.add(search.searchId)
      return next
    })
  }, [])

  const refreshSearch = useCallback(async (searchId) => {
    const search = searchesRef.current.find((item) => item.searchId === searchId)
    if (!search) return
    try {
      const data = await requestJson(`/api/search_soulseek/${searchId}`)
      const results = data.results || []
      setSearches((prev) => prev.map((item) => item.searchId === searchId
        ? { ...item, raw: data, pollCount: (item.pollCount || 0) + 1, resultsCount: data.resultsCount ?? results.length, status: data.status || data.state || item.status }
        : item
      ))
      toast.info('Resultados actualizados')
    } catch (err) {
      toast.error('No se pudieron refrescar los resultados: ' + err.message)
    }
  }, [])

  const cancelSearch = useCallback((searchId) => {
    const search = searchesRef.current.find((item) => item.searchId === searchId)
    if (search?.bulk) bulkStep(search.trackIndex, false)
    setSearches((prev) => prev.filter((item) => item.searchId !== searchId))
    // Avisar al backend para que slskd deje de buscar y libere el slot activo.
    if (searchId) {
      request(`/api/search_soulseek/${searchId}`, { method: 'DELETE' }).catch(() => {})
    }
    toast.info('Búsqueda cancelada')
  }, [bulkStep])

  // Última búsqueda de cada pista, indexada: cada tarjeta la consulta en O(1)
  // en vez de recorrer todas las búsquedas (con cientos de pistas bloqueaba la página).
  const searchByTrack = useMemo(() => {
    const map = new Map()
    searches.forEach((search) => map.set(search.trackIndex, search))
    return map
  }, [searches])

  const getTrackSearch = useCallback((i) => searchByTrack.get(i) || null, [searchByTrack])

  const resetSearches = useCallback(() => {
    bulkRef.current = null
    searchQueueRef.current = []
    searchRunningRef.current = false
    setSearches([])
    setExpandedSearches(new Set())
    setCollapsedSearches(new Set())
  }, [])

  return {
    searches,
    setSearches,
    searchTrack,
    autoSearchAll,
    refreshSearch,
    cancelSearch,
    getTrackSearch,
    expandedSearches,
    collapsedSearches,
    toggleExpandedSearch,
    toggleCollapsedSearch,
    collapseTrackResults,
    resetSearches,
  }
}
