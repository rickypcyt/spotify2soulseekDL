import { ArrowUpCircle, Cpu, LoaderCircle, LogOut, RefreshCw, RotateCw } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { toast } from 'react-toastify'
import { requestJson } from '../api/client'
import { useConfirm } from './ConfirmDialog.jsx'

const CHECK_EVERY_MS = 30 * 60 * 1000
const RESTART_TIMEOUT_MS = 300 * 1000
const PENDING_POLL_MS = 1000

async function currentInstance() {
  try {
    return await requestJson('/api/agent/ping')
  } catch {
    return null
  }
}

/** Espera a que responda una instancia nueva (y, si se pide, con esa versión). */
async function waitForNewInstance(previousInstance, expectedVersion) {
  const deadline = Date.now() + RESTART_TIMEOUT_MS
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 1500))
    const ping = await currentInstance()
    if (ping && ping.instance && ping.instance !== previousInstance && (!expectedVersion || ping.version === expectedVersion)) {
      return true
    }
  }
  return false
}

/**
 * Actualizaciones y acciones del programa (reiniciar, actualizar, reiniciar el
 * motor de Soulseek). `onClose` cierra el menú que las muestra.
 */
export function useAppControls(onClose = () => {}) {
  const confirm = useConfirm()
  const [info, setInfo] = useState(null) // respuesta de /api/update/check
  const [pending, setPending] = useState(null) // respuesta de /api/update/pending
  const [busy, setBusy] = useState(null) // { title, detail } mientras reinicia/actualiza
  const [failed, setFailed] = useState('')
  const [slskdRestarting, setSlskdRestarting] = useState(false)
  const [checking, setChecking] = useState(false)

  const fetchInfo = useCallback(async (force = false) => {
    try {
      setInfo(await requestJson(`/api/update/check${force ? '?force=1' : ''}`))
    } catch {
      // sin conexión con GitHub: se vuelve a intentar en la próxima consulta
    }
  }, [])

  const fetchPending = useCallback(async () => {
    try {
      const data = await requestJson('/api/update/pending')
      setPending(data)
    } catch {
      // no importa: si falla, asumimos que no hay nada pendiente
    }
  }, [])

  // Buscar actualizaciones al cargar y cada media hora (el backend cachea a GitHub).
  useEffect(() => {
    fetchInfo()
    const timer = setInterval(() => fetchInfo(), CHECK_EVERY_MS)
    return () => clearInterval(timer)
  }, [fetchInfo])

  // Consultar estado de actualización pendiente
  useEffect(() => {
    fetchPending()
    const timer = setInterval(() => fetchPending(), PENDING_POLL_MS)
    return () => clearInterval(timer)
  }, [fetchPending])

  const check = async () => {
    setChecking(true)
    await fetchInfo(true)
    setChecking(false)
  }

  const runAndWait = async ({ endpoint, title, detail, expectedVersion, body }) => {
    onClose()
    setFailed('')
    const before = await currentInstance()
    setBusy({ title, detail })
    try {
      await requestJson(endpoint, { method: 'POST', body })
    } catch (err) {
      setBusy(null)
      toast.error(err.message)
      return
    }
    if (await waitForNewInstance(before?.instance, expectedVersion)) {
      window.location.reload()
    } else {
      setFailed('El programa no volvió a responder. Ábrelo de nuevo desde el menú Inicio o con el botón «Abrir spotify2soulseek».')
    }
  }

  const update = async () => {
    const ok = await confirm(
      `Se descargará la v${info.latest} (unos 25 MB) en segundo plano. La actualización se instalará al cerrar el programa.`,
      { title: 'Actualizar spotify2soulseek', confirmLabel: 'Descargar' },
    )
    if (!ok) return
    try {
      await requestJson('/api/update', { method: 'POST' })
      toast.success(`Descargando v${info.latest}... Se instalará al cerrar.`)
      await fetchPending()
    } catch (err) {
      toast.error(err.message)
    }
  }

  const restartForUpdate = async () => {
    if (!pending?.version) return
    const ok = await confirm(
      `Se instalará la v${pending.version} y el programa se reiniciará. Las descargas en curso se interrumpen.`,
      { title: 'Reiniciar para actualizar', confirmLabel: 'Reiniciar' },
    )
    if (!ok) return
    runAndWait({
      endpoint: '/api/update/install',
      method: 'POST',
      body: JSON.stringify({ relaunch: true }),
      title: `Instalando v${pending.version}…`,
      detail: 'El programa se reiniciará actualizado.',
      expectedVersion: pending.version,
    })
  }

  const restartApp = async () => {
    const ok = await confirm('El programa se cerrará y volverá a abrirse. Las descargas en curso se interrumpen.', {
      title: 'Reiniciar programa',
      confirmLabel: 'Reiniciar',
    })
    if (!ok) return
    runAndWait({ endpoint: '/api/app/restart', title: 'Reiniciando…', detail: 'La página se recargará sola cuando vuelva.' })
  }

  const quitApp = async () => {
    const message = isPendingReady
      ? `Se cerrará el programa y se instalará la v${pendingVersion}. Las descargas en curso se interrumpen.`
      : 'Se cerrará el programa y el motor de Soulseek. Las descargas en curso se interrumpen.'
    const ok = await confirm(message, {
      title: 'Cerrar programa',
      confirmLabel: 'Cerrar',
    })
    if (!ok) return
    onClose()
    try {
      if (isPendingReady) {
        await requestJson('/api/update/install', { method: 'POST', body: JSON.stringify({ relaunch: false }) })
        toast.info(`Programa cerrado. Se instalará v${pendingVersion} al salir.`)
      } else {
        await requestJson('/api/app/quit', { method: 'POST' })
        toast.info('Programa cerrado')
      }
    } catch (err) {
      toast.error(err.message)
    }
  }

  const restartSlskd = async () => {
    setSlskdRestarting(true)
    try {
      await requestJson('/api/slskd/restart', { method: 'POST' })
    } catch (err) {
      toast.error(`No se pudo reiniciar el motor de Soulseek: ${err.message}`)
    } finally {
      setSlskdRestarting(false)
      onClose()
    }
  }

  const hasUpdate = Boolean(info?.update_available)
  const isPendingReady = pending?.state === 'ready'
  const isPendingDownloading = pending?.state === 'downloading'
  const pendingVersion = pending?.version || info?.latest

  const overlay = busy && (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-sunken/85 p-4 backdrop-blur-sm" role="alertdialog" aria-live="assertive">
      <div className="w-full max-w-sm rounded border border-line bg-surface p-6 text-center shadow-2xl">
        {failed ? (
          <>
            <p className="text-base font-semibold text-fg">Algo tardó demasiado</p>
            <p className="mt-2 text-sm leading-relaxed text-muted">{failed}</p>
            <div className="mt-5 flex justify-center gap-2">
              <a href="spotify2soulseek://open" className="btn-primary">Abrir spotify2soulseek</a>
              <button type="button" onClick={() => window.location.reload()} className="btn-secondary">Recargar</button>
            </div>
          </>
        ) : (
          <>
            <LoaderCircle size={28} className="mx-auto animate-spin text-accent" />
            <p className="mt-4 text-base font-semibold text-fg">{busy.title}</p>
            <p className="mt-1.5 text-sm text-muted">{busy.detail}</p>
          </>
        )}
      </div>
    </div>
  )

  return {
    info, pending, checking, slskdRestarting, hasUpdate, isPendingReady, isPendingDownloading, pendingVersion,
    check, update, restartForUpdate, restartApp, quitApp, restartSlskd, overlay,
  }
}

export function ProgramPanel({ controls }) {
  const {
    info, pending, checking, slskdRestarting, hasUpdate, isPendingReady, isPendingDownloading, pendingVersion,
    check, update, restartForUpdate, restartApp, quitApp, restartSlskd,
  } = controls
  const menuItem = 'btn-icon flex w-full items-center gap-2.5 rounded !px-2.5 !py-2 text-left text-sm text-fg disabled:opacity-50'

  return (
    <div className="p-2">
      <p className="px-2.5 pb-2 pt-1.5 text-xs text-muted">
        spotify2soulseek {info?.current ? `v${info.current}` : ''}
        {info && !hasUpdate && info.latest ? ' · al día' : ''}
      </p>
      {isPendingDownloading && (
        <div className="px-2.5 py-2 text-sm text-accent">
          <LoaderCircle size={14} className="mr-2 inline animate-spin" />
          Descargando v{pendingVersion}... {pending.progress}%
        </div>
      )}
      {isPendingReady && (
        <button type="button" onClick={restartForUpdate} className={`${menuItem} text-accent`}>
          <ArrowUpCircle size={16} /> v{pendingVersion} descargada · Pulsa para reiniciar
        </button>
      )}
      {hasUpdate && !isPendingDownloading && !isPendingReady && (
        <button type="button" onClick={update} className={`${menuItem} text-accent`}>
          <ArrowUpCircle size={16} /> Actualizar a v{info.latest}
        </button>
      )}
      <button type="button" onClick={check} disabled={checking} className={menuItem}>
        {checking ? <LoaderCircle size={16} className="animate-spin" /> : <RefreshCw size={16} />} Buscar actualizaciones
      </button>
      <div className="my-1 border-t border-line" />
      <button type="button" onClick={restartSlskd} disabled={slskdRestarting} className={menuItem}>
        {slskdRestarting ? <LoaderCircle size={16} className="animate-spin" /> : <Cpu size={16} />} Reiniciar motor de Soulseek
      </button>
      <button type="button" onClick={restartApp} className={menuItem}>
        <RotateCw size={16} /> Reiniciar programa
      </button>
      <button type="button" onClick={quitApp} className={menuItem}>
        <LogOut size={16} /> Cerrar programa
      </button>
    </div>
  )
}
