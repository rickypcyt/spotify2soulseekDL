import { useEffect, useRef, useState } from 'react'
import { Check, CheckCircle2, ChevronLeft, ChevronRight, Copy, Download, ExternalLink, Headphones, LoaderCircle, LogIn, Music2, Plug, X } from 'lucide-react'
import { canLoginToSpotify, loginToSpotify, setSpotifyLoginState, spotifyLoginState, whenSpotifyLoginAvailable } from '../utils/spotifyLogin'

const ALL_STEPS = [
  { id: 'downloads', title: 'Carpeta de descargas', icon: Download },
  { id: 'soulseek', title: 'Cuenta de Soulseek', icon: Music2 },
  // Solo en la app de escritorio: el login se abre en una ventana propia.
  { id: 'listen', title: 'Escuchar en Spotify', icon: Headphones, desktopOnly: true },
  { id: 'spotify', title: 'Cuenta de Spotify', icon: CheckCircle2 },
]

const REDIRECT_URI = 'http://127.0.0.1:8080/callback'

// Variantes definidas en index.css (ganan a los estilos globales de <button>).
const primaryButton = 'btn-primary'
const secondaryButton = 'btn-secondary'
const ghostButton = 'btn-ghost'

const inputClass =
  'mt-1 w-full rounded border border-line bg-sunken px-2.5 py-2 text-sm text-fg placeholder-dim outline-none transition-colors focus:border-[#FFFFFF]/60'

export default function WelcomeWizard({
  config,
  onChange,
  onSave,
  saving,
  defaultDownloadsDir,
  spotifyAuth,
  onStartSpotifyAuth,
  onDone,
}) {
  const stepsFor = (desktop) => ALL_STEPS.filter((s) => !s.desktopOnly || desktop)
  const [steps, setSteps] = useState(() => stepsFor(canLoginToSpotify()))
  const STEPS = steps
  const [step, setStep] = useState(0)
  const stepRef = useRef(step)
  stepRef.current = step
  // La API de la ventana llega un instante después: añadir el paso si aún no se pasó por ahí.
  useEffect(() => {
    let alive = true
    whenSpotifyLoginAvailable().then((desktop) => {
      // Solo si aún no pasó del paso 2: si no, los índices se correrían bajo sus pies.
      if (alive && desktop && stepRef.current < 2) setSteps((current) => (current.length === ALL_STEPS.length ? current : stepsFor(true)))
    })
    return () => { alive = false }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const stepId = STEPS[step]?.id
  const [copied, setCopied] = useState(false)
  const [listenLogin, setListenLogin] = useState(() => (spotifyLoginState() === 'done' ? 'done' : 'idle'))
  const startListenLogin = async () => {
    setListenLogin('waiting')
    setListenLogin((await loginToSpotify()) ? 'done' : 'idle')
  }
  const copyRedirect = async () => {
    try {
      await navigator.clipboard.writeText(REDIRECT_URI)
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    } catch {
      // sin portapapeles: la URI sigue visible para copiarla a mano
    }
  }
  const update = (key, value) => onChange((current) => ({ ...current, [key]: value }))

  const isLast = step === STEPS.length - 1
  const spotifyReady = Boolean(config.spotify_client_id) &&
    (Boolean(config.spotify_client_secret) || Boolean(config.spotify_client_secret_configured))

  const finish = async (connectSpotify) => {
    await onSave()
    if (connectSpotify && spotifyReady) onStartSpotifyAuth()
    onDone()
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-sunken/80 p-4 backdrop-blur-sm">
      <div className="w-full max-w-lg rounded-xl border border-line bg-surface shadow-2xl">
        {/* header */}
        <div className="flex items-start justify-between border-b border-line px-6 py-4">
          <div>
            <h2 className="text-lg font-semibold text-fg">Bienvenido a Spotify → Soulseek</h2>
            <p className="mt-0.5 text-xs text-muted">
              Configuración inicial · paso {step + 1} de {STEPS.length}
            </p>
          </div>
          <button
            type="button"
            onClick={onDone}
            title="Configurar más tarde"
            className="rounded p-1 text-muted transition-colors hover:bg-[#FFFFFF]/10 hover:text-fg"
          >
            <X size={18} />
          </button>
        </div>

        {/* progress */}
        <div className="flex gap-1.5 px-6 pt-4">
          {STEPS.map((s, i) => (
            <div
              key={s.id}
              className={`h-1 flex-1 rounded-full transition-colors ${i <= step ? 'bg-accent' : 'bg-line'}`}
            />
          ))}
        </div>

        {/* body */}
        <div className="px-6 py-5">
          {stepId === 'downloads' && (
            <div>
              <h3 className="text-base font-medium text-fg">¿Dónde guardamos tu música?</h3>
              <p className="mt-1 text-sm leading-relaxed text-muted">
                Aquí se guardarán las canciones que descargues y los previews que conserves en la biblioteca.
              </p>
              <label className="mt-4 block text-sm font-medium text-slate-200">
                Carpeta de descargas
                <input
                  value={config.downloads_dir || ''}
                  onChange={(event) => update('downloads_dir', event.target.value)}
                  placeholder={defaultDownloadsDir || 'C:\\Users\\...\\Music\\Soulseek Downloads'}
                  className={inputClass}
                />
              </label>
              <p className="mt-2 text-xs text-muted">
                Si la dejas vacía se usará: {defaultDownloadsDir || 'la carpeta de música por defecto'}.
              </p>
            </div>
          )}

          {stepId === 'soulseek' && (
            <div>
              <h3 className="text-base font-medium text-fg">Tu cuenta de Soulseek</h3>
              <p className="mt-1 text-sm leading-relaxed text-muted">
                Se usa para buscar y descargar en la red. Si no tienes cuenta, elige un usuario y contraseña nuevos:
                Soulseek la crea automáticamente en el primer inicio de sesión.
              </p>
              <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
                <label className="block text-sm font-medium text-slate-200">
                  Usuario Soulseek
                  <input
                    value={config.soulseek_username || ''}
                    onChange={(event) => update('soulseek_username', event.target.value)}
                    className={inputClass}
                  />
                </label>
                <label className="block text-sm font-medium text-slate-200">
                  Contraseña Soulseek
                  <input
                    type="password"
                    placeholder={config.soulseek_password_configured ? 'guardada' : ''}
                    value={config.soulseek_password || ''}
                    onChange={(event) => update('soulseek_password', event.target.value)}
                    className={inputClass}
                  />
                </label>
              </div>
              <p className="mt-2 text-xs text-muted">
                La contraseña se guarda en el almacén seguro de Windows, nunca en archivos.
              </p>
            </div>
          )}

          {stepId === 'listen' && (
            <div>
              <h3 className="text-base font-medium text-fg">Inicia sesión en Spotify</h3>
              <p className="mt-1 text-sm leading-relaxed text-muted">
                Se abre la página oficial de Spotify en <strong className="text-fg">Edge</strong>. Con la sesión
                abierta allí, «Abrir en Spotify» de cada canción te lleva a tu cuenta para escucharla entera
                o guardarla. Los reproductores dentro de la app siguen siendo vistas previas de 30 segundos.
              </p>
              <p className="mt-2 text-xs text-muted">
                Es distinto de «Conectar Spotify» (siguiente paso), que sirve para cargar tus playlists.
              </p>
              {listenLogin === 'done' ? (
                <p className="mt-4 flex items-center gap-1.5 text-sm text-accent">
                  <CheckCircle2 size={16} /> Abierto en Edge: inicia sesión allí y sigue aquí.
                </p>
              ) : (
                <button
                  type="button"
                  onClick={startListenLogin}
                  disabled={listenLogin === 'waiting'}
                  className={`${primaryButton} mt-4 w-full`}
                >
                  {listenLogin === 'waiting'
                    ? <><LoaderCircle size={15} className="animate-spin" /> Abriendo Edge…</>
                    : <><LogIn size={15} /> Iniciar sesión en Spotify (Edge)</>}
                </button>
              )}
              {listenLogin !== 'done' && (
                <p className="mt-2 text-xs text-dim">
                  Puedes saltarlo y hacerlo más tarde con el botón de iniciar sesión junto a cada reproductor.
                </p>
              )}
            </div>
          )}

          {stepId === 'spotify' && (
            <div>
              <h3 className="text-base font-medium text-fg">Conecta Spotify</h3>
              <p className="mt-3 rounded-lg border border-line bg-sunken px-3 py-2.5 text-xs leading-relaxed text-muted">
                <strong className="text-fg">¿No tienes Spotify Premium?</strong> Spotify lo exige para crear la app.
                Deja esto vacío y pulsa «Guardar y terminar»: podrás cargar playlists de YouTube y SoundCloud,
                importar listas (texto o CSV) y buscar en Soulseek.
              </p>
              <p className="mt-1 text-sm leading-relaxed text-muted">
                Necesario para cargar tus playlists. Crea una app en el panel de desarrolladores de Spotify
                y registra esta Redirect URI:
              </p>
              <div className="mt-3 flex items-stretch gap-2">
                <code className="flex min-w-0 flex-1 items-center truncate rounded-lg border border-line bg-sunken px-3 text-xs text-fg">
                  {REDIRECT_URI}
                </code>
                <button type="button" onClick={copyRedirect} className={`${secondaryButton} shrink-0`} aria-label="Copiar Redirect URI">
                  {copied ? <Check size={15} className="text-accent" /> : <Copy size={15} />}
                  {copied ? 'Copiada' : 'Copiar'}
                </button>
              </div>
              <a
                href="https://developer.spotify.com/dashboard"
                target="_blank"
                rel="noreferrer"
                className={`${secondaryButton} mt-2 w-full`}
              >
                <ExternalLink size={15} /> Abrir panel de desarrolladores de Spotify
              </a>
              <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
                <label className="block text-sm font-medium text-slate-200">
                  Spotify Client ID
                  <input
                    value={config.spotify_client_id || ''}
                    onChange={(event) => update('spotify_client_id', event.target.value)}
                    className={inputClass}
                  />
                </label>
                <label className="block text-sm font-medium text-slate-200">
                  Spotify Client Secret
                  <input
                    type="password"
                    placeholder={config.spotify_client_secret_configured ? 'guardado' : ''}
                    value={config.spotify_client_secret || ''}
                    onChange={(event) => update('spotify_client_secret', event.target.value)}
                    className={inputClass}
                  />
                </label>
              </div>
              {spotifyAuth?.status === 'authenticated' && (
                <p className="mt-3 flex items-center gap-1.5 text-xs text-accent">
                  <CheckCircle2 size={14} /> Spotify conectado.
                </p>
              )}
            </div>
          )}
        </div>

        {/* footer */}
        <div className="flex flex-col-reverse gap-2 border-t border-line px-6 py-4 sm:flex-row sm:items-center sm:justify-between">
          {isLast ? (
            <button type="button" onClick={() => setStep(step - 1)} className={ghostButton}>
              <ChevronLeft size={16} /> Atrás
            </button>
          ) : (
            <button type="button" onClick={onDone} className={ghostButton}>
              Configurar más tarde
            </button>
          )}
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center">
            {!isLast ? (
              <>
                {step > 0 && (
                  <button type="button" onClick={() => setStep(step - 1)} className={secondaryButton}>
                    <ChevronLeft size={16} /> Atrás
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    if (stepId === 'listen' && listenLogin !== 'done') setSpotifyLoginState('skip')
                    setStep(step + 1)
                  }}
                  className={primaryButton}
                >
                  {stepId === 'listen' && listenLogin !== 'done' ? 'Ahora no' : 'Siguiente'} <ChevronRight size={16} />
                </button>
              </>
            ) : (
              <>
                <button type="button" onClick={() => finish(false)} disabled={saving} className={secondaryButton}>
                  {saving && <LoaderCircle size={15} className="animate-spin" />}
                  {saving ? 'Guardando…' : 'Guardar y terminar'}
                </button>
                <button
                  type="button"
                  onClick={() => finish(true)}
                  disabled={saving || !spotifyReady || spotifyAuth?.status === 'authenticating'}
                  title={spotifyReady ? 'Guardar y autorizar Spotify' : 'Completa Client ID y Client Secret'}
                  className={primaryButton}
                >
                  {spotifyAuth?.status === 'authenticating'
                    ? <><LoaderCircle size={15} className="animate-spin" /> Autorizando…</>
                    : <><Plug size={15} /> Conectar Spotify</>}
                </button>
              </>
            )}
          </div>
        </div>
        {isLast && !spotifyReady && (
          <p className="-mt-2 px-6 pb-4 text-xs text-dim sm:text-right">
            Completa Client ID y Client Secret para conectar Spotify.
          </p>
        )}
      </div>
    </div>
  )
}
