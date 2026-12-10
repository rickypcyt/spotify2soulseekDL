import { useEffect, useState } from 'react'
import { AlertTriangle, CheckCircle2, Download, LoaderCircle, MonitorSmartphone, RefreshCw } from 'lucide-react'
import {
  AGENT_UNAUTHORIZED_EVENT,
  REMOTE_MODE,
  getAgentConnection,
  isLoopbackApiBase,
  setAgentConnection,
} from '../api/client'

const DOWNLOAD_URL = import.meta.env.VITE_DOWNLOAD_URL
  || 'https://github.com/rickypcyt/spotify2soulseekDL/releases/latest/download/spotify2soulseek-setup.exe'
// Protocolo web ↔ servidor que necesita esta web (AGENT_API_VERSION en backend/agent_access.py).
const REQUIRED_AGENT_API = 1
const RETRY_MS = 3000

/** Lee `#pair=<token>&api=<url>` (lo abre el exe al arrancar) y lo guarda. */
function consumePairingHash() {
  const hash = window.location.hash.replace(/^#/, '')
  if (!hash.includes('pair=')) return
  const params = new URLSearchParams(hash)
  const token = params.get('pair')
  const apiBase = params.get('api')
  if (token) {
    setAgentConnection({ token, ...(apiBase && isLoopbackApiBase(`${apiBase.replace(/\/$/, '')}/`) ? { apiBase } : {}) })
  }
  window.history.replaceState(null, '', window.location.pathname + window.location.search)
}

/** ¿Hay *algo* escuchando en el puerto? (respuesta opaca, sin CORS).
 *  Sirve para distinguir «no hay servidor» de «servidor antiguo sin soporte web». */
async function serverListening() {
  const { apiBase } = getAgentConnection()
  try {
    await fetch(`${apiBase}/`, { mode: 'no-cors', cache: 'no-store' })
    return true
  } catch {
    return false
  }
}

async function ping() {
  const { apiBase, token } = getAgentConnection()
  const response = await fetch(`${apiBase}/api/agent/ping`, {
    headers: token ? { 'X-Agent-Token': token } : {},
    cache: 'no-store',
  })
  if (!response.ok) throw new Error(`ping ${response.status}`)
  return response.json()
}

function Shell({ children }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-[#0B0D13] p-4">
      <div className="w-full max-w-lg rounded-xl border border-[#2C303D] bg-[#161822] shadow-2xl">
        <div className="border-b border-[#2C303D] px-6 py-4">
          <h1 className="text-lg font-semibold text-[#E9EAF0]">Spotify → Soulseek</h1>
          <p className="mt-0.5 text-xs text-[#8D93A6]">La interfaz corre aquí; las descargas, en tu PC.</p>
        </div>
        <div className="px-6 py-5">{children}</div>
      </div>
    </div>
  )
}

const primaryButton =
  'inline-flex items-center gap-2 rounded-md bg-[#7FD8CC] px-4 py-2 text-sm font-medium text-[#0B0D13] transition-colors hover:bg-[#9BE3DA] disabled:opacity-60'
const secondaryButton =
  'inline-flex items-center gap-2 rounded-md border border-[#2C303D] px-3 py-2 text-sm text-[#8D93A6] transition-colors hover:border-[#3A3F4E] hover:text-[#E9EAF0]'

function AgentGateRemote({ children }) {
  // checking · offline · outdated · unpaired · pairing · ready
  const [status, setStatus] = useState(() => {
    consumePairingHash() // antes del primer ping
    return 'checking'
  })
  const [pairError, setPairError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const recheck = () => setAttempt((n) => n + 1)

  // Sondea el servidor; si no responde, reintenta cada RETRY_MS.
  useEffect(() => {
    let cancelled = false
    let timer
    const run = async () => {
      try {
        const data = await ping()
        if (cancelled) return
        if ((data.api ?? 1) < REQUIRED_AGENT_API) { // v1.2.0 no envía «api»: es el protocolo 1
          setStatus('outdated')
          timer = setTimeout(run, RETRY_MS) // se conecta solo al abrir el exe actualizado
        } else {
          setStatus(data.paired ? 'ready' : 'unpaired')
        }
      } catch {
        const listening = await serverListening()
        if (cancelled) return
        setStatus(listening ? 'outdated' : 'offline')
        timer = setTimeout(run, RETRY_MS)
      }
    }
    run()
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [attempt])

  useEffect(() => {
    const onUnauthorized = () => setStatus('unpaired')
    window.addEventListener(AGENT_UNAUTHORIZED_EVENT, onUnauthorized)
    return () => window.removeEventListener(AGENT_UNAUTHORIZED_EVENT, onUnauthorized)
  }, [])

  const pair = async () => {
    setPairError('')
    setStatus('pairing')
    try {
      const { apiBase } = getAgentConnection()
      const response = await fetch(`${apiBase}/api/agent/pair`, { method: 'POST' })
      const data = await response.json().catch(() => ({}))
      if (!response.ok || !data.token) throw new Error(data.error || 'No se pudo conectar.')
      setAgentConnection({ token: data.token })
      recheck()
    } catch (error) {
      setPairError(error.message === 'Failed to fetch' ? 'El servidor dejó de responder.' : error.message)
      setStatus('unpaired')
    }
  }

  if (status === 'ready') {
    return children
  }

  if (status === 'checking') {
    return (
      <Shell>
        <div className="flex items-center gap-3 text-sm text-[#8D93A6]">
          <LoaderCircle size={18} className="animate-spin" /> Buscando el servidor en tu PC…
        </div>
      </Shell>
    )
  }

  if (status === 'unpaired' || status === 'pairing') {
    return (
      <Shell>
        <div className="flex items-start gap-3">
          <CheckCircle2 size={20} className="mt-0.5 shrink-0 text-[#7FD8CC]" />
          <div>
            <h2 className="text-base font-medium text-[#E9EAF0]">Servidor encontrado</h2>
            <p className="mt-1 text-sm leading-relaxed text-[#8D93A6]">
              Falta autorizar esta página. Al pulsar «Conectar» aparecerá un aviso en tu PC: acéptalo.
            </p>
          </div>
        </div>
        {pairError && <p className="mt-3 text-sm text-[#F08A8A]">{pairError}</p>}
        <div className="mt-5 flex gap-2">
          <button type="button" onClick={pair} disabled={status === 'pairing'} className={primaryButton}>
            {status === 'pairing'
              ? <><LoaderCircle size={16} className="animate-spin" /> Esperando confirmación en tu PC…</>
              : <><MonitorSmartphone size={16} /> Conectar</>}
          </button>
        </div>
      </Shell>
    )
  }

  if (status === 'outdated') {
    return (
      <Shell>
        <div className="flex items-start gap-3">
          <AlertTriangle size={20} className="mt-0.5 shrink-0 text-[#E5B567]" />
          <div>
            <h2 className="text-base font-medium text-[#E9EAF0]">Tu servidor está desactualizado</h2>
            <p className="mt-1 text-sm leading-relaxed text-[#8D93A6]">
              spotify2soulseek está abierto en tu PC, pero es una versión que no puede conectarse con esta web.
              Ciérralo (si no tiene ventana, desde el ícono junto al reloj → Salir), instala la última versión y ábrela.
            </p>
          </div>
        </div>
        <div className="mt-5 flex flex-wrap gap-2">
          <a href={DOWNLOAD_URL} className={primaryButton}>
            <Download size={16} /> Descargar la última versión
          </a>
          <button type="button" onClick={recheck} className={secondaryButton}>
            <RefreshCw size={14} /> Reintentar
          </button>
        </div>
        <p className="mt-4 text-xs text-[#565C6E]">
          También puedes actualizar desde una terminal: <code className="text-[#8D93A6]">spotify2soulseek.exe --update</code>
        </p>
      </Shell>
    )
  }

  // offline
  return (
    <Shell>
      <h2 className="text-base font-medium text-[#E9EAF0]">Instala spotify2soulseek en tu PC</h2>
      <p className="mt-1 text-sm leading-relaxed text-[#8D93A6]">
        Soulseek no funciona dentro del navegador, así que las búsquedas y descargas las hace un pequeño
        programa que corre en tu ordenador (Windows).
      </p>
      <ol className="mt-4 list-decimal space-y-1.5 pl-5 text-sm text-[#C4C8D4]">
        <li>Descarga e instala spotify2soulseek (no pide permisos de administrador).</li>
        <li>Si Windows muestra «Windows protegió tu PC», pulsa «Más información» → «Ejecutar de todas formas».</li>
        <li>Al terminar se abre solo y queda en la bandeja del sistema (junto al reloj). Esta página se conectará sola.</li>
      </ol>
      <div className="mt-5 flex flex-wrap gap-2">
        <a href={DOWNLOAD_URL} className={primaryButton}>
          <Download size={16} /> Descargar para Windows
        </a>
        <button type="button" onClick={recheck} className={secondaryButton}>
          <RefreshCw size={14} /> Reintentar
        </button>
      </div>
      <p className="mt-4 flex items-center gap-2 text-xs text-[#565C6E]">
        <LoaderCircle size={12} className="animate-spin" />
        Buscando el servidor… Si el navegador pregunta por acceso a dispositivos de tu red local, acéptalo.
      </p>
    </Shell>
  )
}

/** En el build web exige un servidor local emparejado; servido por el exe, no hace nada. */
export default function AgentGate({ children }) {
  return REMOTE_MODE ? <AgentGateRemote>{children}</AgentGateRemote> : children
}
