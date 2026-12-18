import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, ArrowUpCircle, CheckCircle2, Download, LoaderCircle, MonitorSmartphone, Play, RefreshCw } from 'lucide-react'
import {
  AGENT_UNAUTHORIZED_EVENT,
  DEMO_MODE,
  REMOTE_MODE,
  getAgentConnection,
  isLoopbackApiBase,
  requestJson,
  setAgentConnection,
} from '../api/client'

const RELEASES = 'https://github.com/rickypcyt/spotify2soulseekDL/releases/latest/download'
// ZIP por defecto: los navegadores ponen trabas a descargar .exe. El instalador queda como alternativa.
const DOWNLOAD_URL = import.meta.env.VITE_DOWNLOAD_URL || `${RELEASES}/spotify2soulseek-server-windows.zip`
// Protocolo que la app registra en Windows al abrirse (backend/desktop.py).
const LAUNCH_URL = 'spotify2soulseek://open'
const EVER_CONNECTED_KEY = 'agent-ever-connected'
const LAUNCH_TIMEOUT_MS = 12000
// Protocolo web ↔ servidor que necesita esta web (AGENT_API_VERSION en backend/agent_access.py).
const REQUIRED_AGENT_API = 1
const RETRY_MS = 3000
// La descarga + instalación de la actualización puede tardar unos minutos.
const UPDATE_TIMEOUT_MS = 300000
const RELEASES_API = 'https://api.github.com/repos/rickypcyt/spotify2soulseekDL/releases/latest'

function parseVersion(value) {
  const match = /^v?(\d+(?:\.\d+)*)/.exec((value || '').trim())
  return match ? match[1].split('.').map(Number) : null
}

/** true si ``current`` es estrictamente menor que ``latest`` (misma regla que backend/updater.py). */
function isOlderVersion(current, latest) {
  const a = parseVersion(current)
  const b = parseVersion(latest)
  if (!a || !b) return false
  const size = Math.max(a.length, b.length)
  for (let i = 0; i < size; i += 1) {
    const diff = (a[i] || 0) - (b[i] || 0)
    if (diff !== 0) return diff < 0
  }
  return false
}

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
    <div className="flex min-h-screen items-center justify-center bg-sunken p-4">
      <div className="w-full max-w-lg rounded-xl border border-line bg-surface shadow-2xl">
        <div className="border-b border-line px-6 py-4">
          <h1 className="text-lg font-semibold text-fg">Spotify → Soulseek</h1>
          <p className="mt-0.5 text-xs text-muted">La interfaz corre aquí; las descargas, en tu PC.</p>
        </div>
        <div className="px-6 py-5">{children}</div>
      </div>
    </div>
  )
}

// Variantes de index.css (ganan a los estilos globales de <button>).
const primaryButton = 'btn-primary'
const secondaryButton = 'btn-secondary'

function readEverConnected() {
  try {
    return window.localStorage.getItem(EVER_CONNECTED_KEY) === '1'
  } catch {
    return false
  }
}

function AgentGateRemote({ children }) {
  // checking · offline · outdated · update · updating · unpaired · pairing · ready
  const [status, setStatus] = useState(() => {
    consumePairingHash() // antes del primer ping
    return 'checking'
  })
  const [pairError, setPairError] = useState('')
  const [attempt, setAttempt] = useState(0)
  // Si ya se conectó alguna vez, el programa está en este PC: se ofrece abrirlo.
  const [everConnected, setEverConnected] = useState(readEverConnected)
  const [launching, setLaunching] = useState(null) // null · 'waiting' · 'failed'
  const [updateInfo, setUpdateInfo] = useState(null) // { current, latest }
  const [updateError, setUpdateError] = useState('')
  // Refs espejo para el bucle de sondeo (no pueden depender de `status` en deps).
  const updatingRef = useRef(false)
  const updateDeadlineRef = useRef(0)
  const acceptedOldRef = useRef(false)
  const latestReleaseRef = useRef(undefined) // undefined = aún no consultada
  const recheck = () => setAttempt((n) => n + 1)

  // Última release publicada (una vez por carga; si falla, no se bloquea la conexión).
  const fetchLatestRelease = async () => {
    if (latestReleaseRef.current !== undefined) return latestReleaseRef.current
    try {
      const response = await fetch(RELEASES_API, { cache: 'no-store' })
      const data = response.ok ? await response.json() : null
      const tag = (data?.tag_name || '').trim()
      latestReleaseRef.current = tag ? { version: tag.replace(/^v/, '') } : null
    } catch {
      latestReleaseRef.current = null
    }
    return latestReleaseRef.current
  }

  // Sondea el servidor; si no responde, reintenta cada RETRY_MS.
  useEffect(() => {
    let cancelled = false
    let timer
    const schedule = () => {
      timer = setTimeout(run, RETRY_MS)
    }
    const run = async () => {
      try {
        const data = await ping()
        if (cancelled) return
        if ((data.api ?? 1) < REQUIRED_AGENT_API) { // v1.2.0 no envía «api»: es el protocolo 1
          updatingRef.current = false
          setStatus('outdated')
          schedule() // se conecta solo al abrir el exe actualizado
          return
        }
        const release = await fetchLatestRelease()
        const outdated = Boolean(release && data.version && isOlderVersion(data.version, release.version))
        if (updatingRef.current) {
          if (outdated && Date.now() < updateDeadlineRef.current) {
            setStatus('updating') // la versión vieja sigue instalada: el update corre en el PC
            schedule()
            return
          }
          const timedOut = outdated
          updatingRef.current = false
          if (timedOut) {
            setUpdateError('La actualización no terminó a tiempo. Prueba a descargarla a mano.')
            setStatus('update')
            schedule()
            return
          }
          // Volvió una instancia que ya no está vieja: sigue el flujo normal.
        }
        if (outdated && !acceptedOldRef.current) {
          setUpdateInfo({ current: data.version, latest: release.version })
          setStatus('update')
          schedule()
          return
        }
        setStatus(data.paired ? 'ready' : 'unpaired')
        setLaunching(null)
        if (!readEverConnected()) {
          try {
            window.localStorage.setItem(EVER_CONNECTED_KEY, '1')
          } catch {
            // sin almacenamiento: se volverá a ofrecer la descarga
          }
          setEverConnected(true)
        }
      } catch {
        if (updatingRef.current) {
          if (Date.now() < updateDeadlineRef.current) {
            setStatus('updating') // el programa se está reiniciando para instalarse
            schedule()
            return
          }
          updatingRef.current = false
          setUpdateError('El servidor no volvió tras actualizar. Ábrelo a mano o descarga la última versión.')
          setStatus('update')
          schedule()
          return
        }
        const listening = await serverListening()
        if (cancelled) return
        setStatus(listening ? 'outdated' : 'offline')
        schedule()
      }
    }
    run()
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt])

  useEffect(() => {
    const onUnauthorized = () => setStatus('unpaired')
    window.addEventListener(AGENT_UNAUTHORIZED_EVENT, onUnauthorized)
    return () => window.removeEventListener(AGENT_UNAUTHORIZED_EVENT, onUnauthorized)
  }, [])

  // Abre el programa vía spotify2soulseek://. El navegador pide permiso (una vez si se
  // marca «Recordar»); si en unos segundos no responde, se sugiere abrirlo a mano.
  useEffect(() => {
    if (launching !== 'waiting') return undefined
    const timer = setTimeout(() => setLaunching('failed'), LAUNCH_TIMEOUT_MS)
    return () => clearTimeout(timer)
  }, [launching])
  const launchApp = () => {
    setLaunching('waiting')
    window.location.href = LAUNCH_URL
    recheck()
  }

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

  // Pide al servidor que se actualice solo (descarga, instala y reinicia).
  // El bucle de sondeo detecta la instancia nueva y pasa a ready.
  const applyUpdate = async () => {
    setUpdateError('')
    try {
      await requestJson('/api/update', { method: 'POST' })
    } catch (error) {
      setUpdateError(`El servidor no pudo actualizarse desde la web (${error.message}). Descarga la última versión a mano.`)
      return
    }
    updatingRef.current = true
    updateDeadlineRef.current = Date.now() + UPDATE_TIMEOUT_MS
    setStatus('updating')
  }

  const acceptOldVersion = () => {
    acceptedOldRef.current = true
    setUpdateError('')
    recheck()
  }

  if (status === 'ready') {
    return children
  }

  if (status === 'checking') {
    return (
      <Shell>
        <div className="flex items-center gap-3 text-sm text-muted">
          <LoaderCircle size={18} className="animate-spin" /> Buscando el servidor en tu PC…
        </div>
      </Shell>
    )
  }

  if (status === 'unpaired' || status === 'pairing') {
    return (
      <Shell>
        <div className="flex items-start gap-3">
          <CheckCircle2 size={20} className="mt-0.5 shrink-0 text-accent" />
          <div>
            <h2 className="text-base font-medium text-fg">Servidor encontrado</h2>
            <p className="mt-1 text-sm leading-relaxed text-muted">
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

  if (status === 'updating') {
    return (
      <Shell>
        <div className="flex items-center gap-3 text-sm text-muted">
          <LoaderCircle size={18} className="animate-spin" /> Actualizando a v{updateInfo?.latest}…
        </div>
        <p className="mt-3 text-sm leading-relaxed text-muted">
          El programa descarga e instala la versión nueva y se reinicia solo. Esta página se conectará
          automáticamente; puede tardar un par de minutos.
        </p>
      </Shell>
    )
  }

  if (status === 'update') {
    return (
      <Shell>
        <div className="flex items-start gap-3">
          <ArrowUpCircle size={20} className="mt-0.5 shrink-0 text-accent" />
          <div>
            <h2 className="text-base font-medium text-fg">Hay una versión nueva: v{updateInfo?.latest}</h2>
            <p className="mt-1 text-sm leading-relaxed text-muted">
              El servidor en tu PC es la v{updateInfo?.current}. Actualízalo para continuar: la web se
              conectará sola cuando termine. Si prefieres hacerlo a mano, descarga la última versión.
            </p>
          </div>
        </div>
        {updateError && <p className="mt-3 text-sm text-[#F08A8A]">{updateError}</p>}
        <div className="mt-5 flex flex-wrap gap-2">
          <button type="button" onClick={applyUpdate} className={primaryButton}>
            <Download size={16} /> Actualizar ahora
          </button>
          <a href={DOWNLOAD_URL} className={secondaryButton}>
            <Download size={16} /> Descargar ZIP
          </a>
        </div>
        <button
          type="button"
          onClick={acceptOldVersion}
          className="mt-4 text-xs text-dim underline-offset-2 hover:text-muted hover:underline"
        >
          Usar la versión actual de todos modos
        </button>
      </Shell>
    )
  }

  if (status === 'outdated') {
    return (
      <Shell>
        <div className="flex items-start gap-3">
          <AlertTriangle size={20} className="mt-0.5 shrink-0 text-[#E5B567]" />
          <div>
            <h2 className="text-base font-medium text-fg">Tu servidor está desactualizado</h2>
            <p className="mt-1 text-sm leading-relaxed text-muted">
              spotify2soulseek está abierto en tu PC, pero es una versión que no puede conectarse con esta web.
              Ciérralo (desde el ícono junto al reloj → Salir), descarga la última versión —suele quedar en tu
              carpeta Descargas—, abre el <code>spotify2soulseek.exe</code> más reciente y vuelve aquí.
            </p>
          </div>
        </div>
        <div className="mt-5 flex flex-wrap gap-2">
          <a href={DOWNLOAD_URL} className={primaryButton}>
            <Download size={16} /> Descargar la última versión (ZIP)
          </a>
          <button type="button" onClick={recheck} className={secondaryButton}>
            <RefreshCw size={14} /> Reintentar
          </button>
        </div>
        <p className="mt-4 text-xs text-dim">
          También puedes actualizar desde una terminal: <code className="text-muted">spotify2soulseek.exe --update</code>
        </p>
      </Shell>
    )
  }

  // offline
  const launchHint = launching === 'waiting'
    ? 'Abriendo… Si el navegador pregunta, permite abrir spotify2soulseek (marca «Recordar» para no volver a verlo).'
    : launching === 'failed'
      ? '¿No se abrió? Abre spotify2soulseek.exe a mano una vez (si moviste la carpeta, así se vuelve a registrar).'
      : ''
  return (
    <Shell>
      {everConnected ? (
        <>
          <h2 className="text-base font-medium text-fg">spotify2soulseek no está abierto</h2>
          <p className="mt-1 text-sm leading-relaxed text-muted">
            Ábrelo desde aquí. Si prefieres no hacerlo cada vez, activa «Iniciar con Windows» en su ícono junto al reloj.
          </p>
          <div className="mt-5 flex flex-wrap gap-2">
            <button type="button" onClick={launchApp} className={primaryButton}>
              <Play size={15} fill="currentColor" strokeWidth={0} /> Abrir spotify2soulseek
            </button>
            <a href={DOWNLOAD_URL} className={secondaryButton}>
              <Download size={15} /> Descargar última versión
            </a>
          </div>
        </>
      ) : (
        <>
          <h2 className="text-base font-medium text-fg">Descarga la última versión para tu PC</h2>
          <p className="mt-1 text-sm leading-relaxed text-muted">
            Soulseek no funciona dentro del navegador: las búsquedas y descargas las hace un pequeño programa en tu
            ordenador (Windows). Solo se descarga una vez; después se actualiza solo.
          </p>
          <ol className="mt-4 list-decimal space-y-1.5 pl-5 text-sm text-fg">
            <li>Descarga el ZIP de la última versión. Normalmente queda en tu carpeta <strong className="text-muted">Descargas</strong>.</li>
            <li>Descomprímelo si hace falta y abre <code className="rounded bg-sunken px-1 text-fg">spotify2soulseek.exe</code>. Si tienes varias copias, usa la del ZIP más reciente.</li>
            <li>La primera vez descarga su motor de Soulseek y queda en la bandeja (junto al reloj); esta página se conecta sola.</li>
          </ol>
          <div className="mt-5 flex flex-wrap gap-2">
            <a href={DOWNLOAD_URL} className={primaryButton}>
              <Download size={15} /> Descargar última versión
            </a>
            <button type="button" onClick={launchApp} className={secondaryButton}>
              <Play size={15} fill="currentColor" strokeWidth={0} /> Ya lo tengo: abrir
            </button>
          </div>
        </>
      )}
      {launchHint && <p className="mt-3 text-xs leading-relaxed text-muted">{launchHint}</p>}
      <p className="mt-4 flex items-center gap-2 text-xs text-dim">
        <LoaderCircle size={12} className="animate-spin" />
        Buscando el programa en tu PC… Si el navegador pregunta por acceso a tu red local, acéptalo.
      </p>
    </Shell>
  )
}

/** En el build web exige un servidor local emparejado; servido por el exe, no hace nada. */
export default function AgentGate({ children }) {
  return REMOTE_MODE && !DEMO_MODE ? <AgentGateRemote>{children}</AgentGateRemote> : children
}
