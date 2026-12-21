import AudioPlayer from './AudioPlayer'
import { useEffect, useRef, useState } from 'react'
import { LogIn, RefreshCw } from 'lucide-react'
import PlaylistSelectModal from './PlaylistSelectModal'
import { DEMO_MODE } from '../api/client'
import { loadSpotifyIframeApi, registerSpotifyController } from '../player/exclusivePlayback'

// Cada embed de Spotify es una app web entera (JS, audio, animaciones). Con uno
// por tarjeta y sin desmontarlos nunca, tras recorrer la playlist quedaban
// decenas vivos: el scroll se arrastraba y Spotify dejaba de cargar algunos.
// Ahora el iframe solo existe cerca de la vista; fuera, una caja vacía de la
// misma altura. El que el usuario ha tocado (puede estar sonando) no se quita.
const EMBED_MARGIN = '400px 0px'
// Pasar de largo con el scroll no debe pedir nada a Spotify: solo se carga lo
// que se queda cerca un momento, y se suelta con algo de margen al alejarse.
const SHOW_DELAY_MS = 300
const HIDE_DELAY_MS = 1500
// Spotify corta (embed en blanco) si le llegan muchas cargas a la vez: van en fila.
const MAX_CONCURRENT_LOADS = 2
// Si un embed no termina de cargar en este tiempo, se reintenta.
const LOAD_TIMEOUT_MS = 10000
const MAX_RETRIES = 2

const loadQueue = { active: 0, waiting: [] }

// Sin sesión de Spotify en la ventana de la app, el embed solo deja oír ~30 s. El login
// del propio embed se abriría en el navegador del sistema (otra sesión): se hace en una
// ventana de la app, que comparte cookies, y luego se recargan todos los embeds.
const LOGIN_EVENT = 'spotify-embed-login'

function spotifyLoginApi() {
  return typeof window !== 'undefined' ? window.pywebview?.api?.open_spotify_login : undefined
}

async function loginToSpotify() {
  const open = spotifyLoginApi()
  if (!open) return
  if (await open()) window.dispatchEvent(new Event(LOGIN_EVENT))
}

function pumpQueue() {
  while (loadQueue.active < MAX_CONCURRENT_LOADS && loadQueue.waiting.length > 0) {
    loadQueue.active += 1
    loadQueue.waiting.shift()()
  }
}

/** Pide turno para cargar. Devuelve cancel(); el turno se libera con release(). */
function requestLoadSlot(onGranted) {
  let state = 'waiting'
  const grant = () => {
    state = 'granted'
    onGranted()
  }
  loadQueue.waiting.push(grant)
  pumpQueue()
  const release = () => {
    if (state === 'waiting') {
      loadQueue.waiting = loadQueue.waiting.filter((fn) => fn !== grant)
    } else if (state === 'granted') {
      loadQueue.active -= 1
      pumpQueue()
    }
    state = 'done'
  }
  return release
}

function useEmbedVisibility(reloadKey) {
  // Callback ref: la caja puede aparecer más tarde (al abrir el embed desde la preview).
  const [box, boxRef] = useState(null)
  const frameRef = useRef(null)
  const [near, setNear] = useState(false)
  const [pinned, setPinned] = useState(false)
  const [allowed, setAllowed] = useState(false)  // tiene turno o ya cargó
  const [retry, setRetry] = useState(0)
  const releaseRef = useRef(null)
  const loadedRef = useRef(false)

  useEffect(() => {
    if (!box) return undefined
    if (typeof IntersectionObserver === 'undefined') {
      setNear(true)
      return undefined
    }
    let timer = null
    const observer = new IntersectionObserver(([entry]) => {
      clearTimeout(timer)
      const visible = entry.isIntersecting
      timer = setTimeout(() => setNear(visible), visible ? SHOW_DELAY_MS : HIDE_DELAY_MS)
    }, { rootMargin: EMBED_MARGIN })
    observer.observe(box)
    return () => {
      clearTimeout(timer)
      observer.disconnect()
    }
  }, [box])

  const wanted = near || pinned

  // Turno en la fila de cargas: se pide al acercarse (o al recargar/reintentar).
  useEffect(() => {
    if (!wanted) {
      setAllowed(false)
      return undefined
    }
    setAllowed(false)
    const release = requestLoadSlot(() => setAllowed(true))
    releaseRef.current = release
    return () => {
      release()
      releaseRef.current = null
    }
  }, [wanted, reloadKey, retry])

  // Sin onLoad a tiempo: se suelta el turno y se reintenta.
  useEffect(() => {
    if (!allowed) return undefined
    loadedRef.current = false
    const timer = setTimeout(() => {
      if (loadedRef.current) return
      releaseRef.current?.()
      setRetry((n) => (n < MAX_RETRIES ? n + 1 : n))
    }, LOAD_TIMEOUT_MS)
    frameRef.current?.addEventListener('load', () => clearTimeout(timer), { once: true })
    return () => clearTimeout(timer)
  }, [allowed])

  const onLoad = () => {
    loadedRef.current = true
    releaseRef.current?.()
  }

  // Un clic dentro del iframe quita el foco a la ventana y lo deja en el iframe.
  useEffect(() => {
    if (pinned) return undefined
    const onBlur = () => {
      setTimeout(() => {
        if (frameRef.current && document.activeElement === frameRef.current) setPinned(true)
      }, 0)
    }
    window.addEventListener('blur', onBlur)
    return () => window.removeEventListener('blur', onBlur)
  }, [pinned])

  return { boxRef, frameRef, show: wanted && allowed, frameKey: `${reloadKey}-${retry}`, onLoad }
}

const EMBED_HEIGHT = 352
const FRAME_STYLE = { border: 0, borderRadius: '12px' }

/**
 * Embed creado con la iFrame API de Spotify: avisa cuando empieza a sonar (para pausar
 * lo demás, ver exclusivePlayback) y se puede pausar desde fuera. Si la API no carga,
 * cae al iframe normal (suena, pero sin coordinarse con el resto).
 */
function SpotifyApiFrame({ trackId, frameRef, onLoad }) {
  const hostRef = useRef(null)
  const onLoadRef = useRef(onLoad)
  onLoadRef.current = onLoad
  const [apiFailed, setApiFailed] = useState(false)

  useEffect(() => {
    if (apiFailed) return undefined
    const host = hostRef.current
    if (!host) return undefined
    let cancelled = false
    let controller = null
    let unregister = null
    // La API reemplaza este nodo por el iframe: no es de React.
    const target = document.createElement('div')
    host.appendChild(target)
    loadSpotifyIframeApi().then((api) => {
      if (cancelled) return
      api.createController(target, { uri: `spotify:track:${trackId}`, width: '100%', height: EMBED_HEIGHT }, (ctrl) => {
        if (cancelled) {
          ctrl.destroy?.()
          return
        }
        controller = ctrl
        const iframe = host.querySelector('iframe')
        if (iframe) {
          Object.assign(iframe.style, { ...FRAME_STYLE, display: 'block' })
          iframe.title = 'Reproductor de Spotify'
          frameRef.current = iframe
        }
        unregister = registerSpotifyController(ctrl)
        ctrl.addListener('ready', () => onLoadRef.current?.())
      })
    }).catch(() => {
      if (!cancelled) setApiFailed(true)
    })
    return () => {
      cancelled = true
      unregister?.()
      try {
        controller?.destroy?.()
      } catch {
        // ya destruido
      }
      host.replaceChildren()
      frameRef.current = null
    }
  }, [trackId, apiFailed, frameRef])

  if (apiFailed) {
    return (
      <iframe
        ref={frameRef}
        src={`https://open.spotify.com/embed/track/${trackId}?utm_source=generator`}
        onLoad={onLoad}
        title="Reproductor de Spotify"
        width="100%"
        height={EMBED_HEIGHT}
        frameBorder="0"
        allowFullScreen
        className="block"
        style={FRAME_STYLE}
        allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture"
      />
    )
  }
  return <div ref={hostRef} className="h-full w-full" />
}

export default function SpotifyEmbed({
  trackId,
  spotifyUrl,
  previewUrl,
  open,
  onToggle,
  trackName,
  artists,
  localPlaylists = [],
  onSaveToLibrary,
}) {
  const [saveMenuOpen, setSaveMenuOpen] = useState(false)
  const [reloadKey, setReloadKey] = useState(0)
  const { boxRef, frameRef, show, frameKey, onLoad } = useEmbedVisibility(reloadKey)
  // Tras iniciar sesión, todos los embeds se recargan para mostrar la canción entera.
  useEffect(() => {
    const reload = () => setReloadKey((key) => key + 1)
    window.addEventListener(LOGIN_EVENT, reload)
    return () => window.removeEventListener(LOGIN_EVENT, reload)
  }, [])
  // En la demo las canciones son inventadas: el reproductor de Spotify no las encuentra.
  if (DEMO_MODE || (!trackId && !previewUrl)) return null

  const embedUrl = trackId
    ? `https://open.spotify.com/embed/track/${trackId}?utm_source=generator`
    : null

  const reloadPlayer = () => setReloadKey((key) => key + 1)

  // Embed de Spotify a 352 px: el reproductor completo (portada grande, barra de
  // tiempo para saltar dentro del track y, en álbumes/playlists, la lista entera).
  const embedFrame = (
    <div className="flex items-center gap-1.5">
      <div ref={boxRef} className="min-w-0 flex-1" style={{ height: EMBED_HEIGHT }}>
      {show ? (
        <SpotifyApiFrame key={frameKey} trackId={trackId} frameRef={frameRef} onLoad={onLoad} />
      ) : (
        <div className="h-full w-full rounded-xl bg-sunken" aria-hidden="true" />
      )}
      </div>
      {/* Fuera del iframe: dentro taparía el logo de Spotify de la esquina. */}
      <div className="flex shrink-0 flex-col gap-1.5">
        <button
          type="button"
          onClick={reloadPlayer}
          title="Recargar reproductor"
          aria-label="Recargar reproductor"
          className="rounded border border-line p-1.5 text-muted transition-colors hover:border-[#FFFFFF]/40 hover:text-fg"
        >
          <RefreshCw size={11} />
        </button>
        {spotifyLoginApi() && (
          <button
            type="button"
            onClick={loginToSpotify}
            title="Iniciar sesión en Spotify para escuchar la canción entera (no solo 30 s)"
            aria-label="Iniciar sesión en Spotify"
            className="rounded border border-line p-1.5 text-muted transition-colors hover:border-[#1DB954]/60 hover:text-[#1DB954]"
          >
            <LogIn size={11} />
          </button>
        )}
      </div>
    </div>
  )

  return (
    <div className="mt-3">
      {open && embedUrl ? (
        embedFrame
      ) : previewUrl ? (
        <div className="flex items-center gap-2">
          <AudioPlayer
            key={reloadKey}
            size="sm"
            src={previewUrl}
            className="min-w-0 flex-1"
          />
          <button
            type="button"
            onClick={reloadPlayer}
            title="Recargar preview"
            aria-label="Recargar preview"
            className="shrink-0 rounded border border-line px-1.5 py-1 text-muted transition-colors hover:border-[#FFFFFF]/40 hover:text-fg"
          >
            <RefreshCw size={11} />
          </button>
          {trackId && (
            <button
              type="button"
              onClick={onToggle}
              title="Abrir embed completo de Spotify"
              className="shrink-0 rounded border border-line px-2 py-1 text-[10px] text-muted transition-colors hover:border-[#FFFFFF]/40 hover:text-fg"
            >
              Spotify
            </button>
          )}
          {onSaveToLibrary && localPlaylists.length > 0 && (
            <>
              <button
                type="button"
                onClick={() => setSaveMenuOpen(true)}
                title="Guardar preview en la biblioteca"
                className="shrink-0 rounded border border-[#FFFFFF]/40 px-2 py-1 text-[10px] text-[#FFFFFF] transition-colors hover:bg-[#FFFFFF]/10"
              >
                guardar
              </button>
              <PlaylistSelectModal
                open={saveMenuOpen}
                playlists={localPlaylists}
                subtitle={[artists, trackName].filter(Boolean).join(' · ')}
                allowCreate
                onClose={() => setSaveMenuOpen(false)}
                onSelect={(playlist) => {
                  setSaveMenuOpen(false)
                  onSaveToLibrary({ previewUrl, trackName, artists }, playlist || undefined)
                }}
              />
            </>
          )}
        </div>
      ) : embedUrl ? (
        embedFrame
      ) : null}
      {spotifyUrl && (
        <a
          href={spotifyUrl}
          target="_blank"
          rel="noreferrer"
          className="mt-1 inline-block text-[10px] text-muted underline-offset-2 hover:text-fg hover:underline"
        >
          Abrir en Spotify
        </a>
      )}
    </div>
  )
}
