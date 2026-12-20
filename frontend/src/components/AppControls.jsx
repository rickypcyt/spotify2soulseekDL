import { ArrowUpCircle, Cpu, LoaderCircle, LogOut, Power, RefreshCw, RotateCw } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'react-toastify'
import { requestJson } from '../api/client'
import { useConfirm } from './ConfirmDialog.jsx'

const CHECK_EVERY_MS = 30 * 60 * 1000
const RESTART_TIMEOUT_MS = 180 * 1000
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
 * Navbar: aviso de actualización y menú del programa (reiniciar, actualizar,
 * reiniciar el motor de Soulseek). Así no hay que volver a descargar nada a mano.
 */
export default function AppControls() {
  const confirm = useConfirm()
  const [info, setInfo] = useState(null) // respuesta de /api/update/check
  const [pending, setPending] = useState(null) // respuesta de /api/update/pending
  const [menuOpen, setMenuOpen] = useState(false)
  const [busy, setBusy] = useState(null) // { title, detail } mientras reinicia/actualiza
  const [failed, setFailed] = useState('')
  const [slskdRestarting, setSlskdRestarting] = useState(false)
  const [checking, setChecking] = useState(false)
  const menuRef = useRef(null)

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

  useEffect(() => {
    if (!menuOpen) return undefined
    const onPointerDown = (event) => {
      if (menuRef.current && !menuRef.current.contains(event.target)) setMenuOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [menuOpen])

  const runAndWait = async ({ endpoint, title, detail, expectedVersion, body }) => {
    setMenuOpen(false)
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
    setMenuOpen(false)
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
      toast.success('Motor de Soulseek reiniciado')
    } catch (err) {
      toast.error(`No se pudo reiniciar el motor de Soulseek: ${err.message}`)
    } finally {
      setSlskdRestarting(false)
      setMenuOpen(false)
    }
  }

  const hasUpdate = Boolean(info?.update_available)
  const isPendingReady = pending?.state === 'ready'
  const isPendingDownloading = pending?.state === 'downloading'
  const pendingVersion = pending?.version || info?.latest
  const menuItem = 'btn-icon flex w-full items-center gap-2.5 rounded !px-2.5 !py-2 text-left text-sm text-fg disabled:opacity-50'

  return (
    <>
      {hasUpdate && !isPendingReady && (
        <button
          type="button"
          onClick={update}
          title={`Actualizar de v${info.current} a v${info.latest}`}
          className="btn-icon flex shrink-0 items-center gap-2 rounded !bg-accent-2/15 !px-3 !py-1.5 text-sm font-medium text-accent-2 hover:!bg-accent-2/25"
        >
          <ArrowUpCircle size={16} />
          <span className="hidden sm:inline">Actualizar a v{info.latest}</span>
        </button>
      )}
      {isPendingReady && (
        <button
          type="button"
          onClick={restartForUpdate}
          title={`Reiniciar para instalar v${pendingVersion}`}
          className="btn-icon flex shrink-0 items-center gap-2 rounded !bg-accent-2/15 !px-3 !py-1.5 text-sm font-medium text-accent-2 hover:!bg-accent-2/25"
        >
          <LoaderCircle size={16} className="animate-spin" />
          <span className="hidden sm:inline">Reiniciar para v{pendingVersion}</span>
        </button>
      )}

      <div ref={menuRef} className="relative shrink-0">
        <button
          type="button"
          onClick={() => setMenuOpen((open) => !open)}
          aria-expanded={menuOpen}
          title="Programa"
          aria-label="Menú del programa"
          className="btn-icon relative flex h-9 w-9 items-center justify-center rounded text-muted hover:text-fg"
        >
          <Power size={16} />
          {hasUpdate && <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-accent" aria-hidden="true" />}
        </button>
        {menuOpen && (
          <div role="menu" className="absolute right-0 top-full z-50 mt-2 w-72 rounded border border-line bg-surface p-1.5 shadow-[0_14px_32px_rgba(0,0,0,0.45)]">
            <p className="px-2.5 pb-2 pt-1.5 text-xs text-muted">
              spotify2soulseek {info?.current ? `v${info.current}` : ''}
              {info && !hasUpdate && info.latest ? ' · al día' : ''}
            </p>
            {isPendingDownloading && (
              <div className="px-2.5 py-2 text-sm text-accent">
                <LoaderCircle size={14} className="inline animate-spin mr-2" />
                Descargando v{pendingVersion}... {pending.progress}%
              </div>
            )}
            {isPendingReady && (
              <button type="button" role="menuitem" onClick={restartForUpdate} className={`${menuItem} text-accent`}>
                <LoaderCircle size={16} className="animate-spin" /> Reiniciar para v{pendingVersion}
              </button>
            )}
            {hasUpdate && !isPendingDownloading && !isPendingReady && (
              <button type="button" role="menuitem" onClick={update} className={`${menuItem} text-accent`}>
                <ArrowUpCircle size={16} /> Actualizar a v{info.latest}
              </button>
            )}
            <button type="button" role="menuitem" onClick={check} disabled={checking} className={menuItem}>
              {checking ? <LoaderCircle size={16} className="animate-spin" /> : <RefreshCw size={16} />} Buscar actualizaciones
            </button>
            <div className="my-1 border-t border-line" />
            <button type="button" role="menuitem" onClick={restartSlskd} disabled={slskdRestarting} className={menuItem}>
              {slskdRestarting ? <LoaderCircle size={16} className="animate-spin" /> : <Cpu size={16} />} Reiniciar motor de Soulseek
            </button>
            <button type="button" role="menuitem" onClick={restartApp} className={menuItem}>
              <RotateCw size={16} /> Reiniciar programa
            </button>
            <button type="button" role="menuitem" onClick={quitApp} className={menuItem}>
              <LogOut size={16} /> Cerrar programa
            </button>
          </div>
        )}
      </div>

      {busy && (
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
      )}
    </>
  )
}
