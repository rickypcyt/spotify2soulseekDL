import { useCallback, useEffect, useRef, useState } from 'react'
import { requestJson } from '../api/client'
import { isCompletedTransfer } from '../constants'

// Poll rápido cuando hay transfers activos; lento en reposo.
const FAST_INTERVAL_MS = 3000
const SLOW_INTERVAL_MS = 30000

export function useDiagnostics() {
  const [diagnostics, setDiagnostics] = useState(null)
  const diagnosticsRef = useRef(diagnostics)

  useEffect(() => {
    diagnosticsRef.current = diagnostics
  }, [diagnostics])

  // Cada cambio optimista sube la versión: una respuesta de /api/diagnostics que
  // salió antes de ese cambio llega con datos viejos y se descarta, para que el
  // archivo movido no "reaparezca" un instante.
  const versionRef = useRef(0)

  const fetchDiagnostics = useCallback(async () => {
    const startedAt = versionRef.current
    try {
      const data = await requestJson('/api/diagnostics')
      if (startedAt !== versionRef.current) return
      setDiagnostics(data)
    } catch {}
  }, [])

  const patchDiagnostics = useCallback((updater) => {
    versionRef.current += 1
    setDiagnostics((prev) => (prev ? updater(prev) : prev))
  }, [])

  useEffect(() => {
    let cancelled = false
    let timer = null

    const tick = async () => {
      await fetchDiagnostics()
      if (cancelled) return
      const transfers = diagnosticsRef.current?.transfers || []
      const hasActive = transfers.some((transfer) => !isCompletedTransfer(transfer))
      // Mientras slskd no esté logueado en el servidor de Soulseek, refrescar
      // rápido para que el estado de conexión se actualice en la UI.
      const slskd = diagnosticsRef.current?.configuration?.slskd
      const slskdNotReady = Boolean(slskd && slskd.reachable && !slskd.loggedIn)
      const nextDelay = hasActive || slskdNotReady ? FAST_INTERVAL_MS : SLOW_INTERVAL_MS
      timer = setTimeout(tick, nextDelay)
    }

    timer = setTimeout(tick, 0)
    return () => {
      cancelled = true
      if (timer) clearTimeout(timer)
    }
  }, [fetchDiagnostics])

  return { diagnostics, fetchDiagnostics, patchDiagnostics }
}
