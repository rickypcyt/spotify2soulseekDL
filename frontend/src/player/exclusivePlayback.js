// Solo suena una cosa a la vez: el reproductor de la app, las previews (<audio> de la
// página) y los embeds de Spotify. Cuando algo empieza a sonar, se pausa lo demás.
//
// Los <audio> de la página se vigilan con un único listener de «play» en captura (el
// evento no burbujea). Los decks del mixer son <audio> sueltos, fuera del documento:
// no los ve y pueden sonar juntos, que es lo que se quiere al mezclar.

const spotifyPlaying = new Map() // controller → true mientras suena

function pauseAllExcept(except) {
  document.querySelectorAll('audio, video').forEach((media) => {
    if (media !== except && !media.paused) media.pause()
  })
  spotifyPlaying.forEach((playing, controller) => {
    if (controller !== except && playing) {
      spotifyPlaying.set(controller, false)
      try {
        controller.pause()
      } catch {
        // embed ya destruido
      }
    }
  })
}

let installed = false

/** Se llama una vez al arrancar la interfaz. */
export function installExclusivePlayback() {
  if (installed || typeof document === 'undefined') return
  installed = true
  document.addEventListener('play', (event) => pauseAllExcept(event.target), true)
}

/** Registra un embed de Spotify (controller de la iFrame API). Devuelve la baja. */
export function registerSpotifyController(controller) {
  spotifyPlaying.set(controller, false)
  controller.addListener('playback_update', (event) => {
    const playing = event?.data ? !event.data.isPaused : false
    const was = spotifyPlaying.get(controller)
    if (was === undefined) return
    spotifyPlaying.set(controller, playing)
    if (playing && !was) pauseAllExcept(controller)
  })
  return () => spotifyPlaying.delete(controller)
}

// ---- iFrame API de Spotify (https://open.spotify.com/embed/iframe-api/v1) ----

let iframeApiPromise = null

/** Carga el script una sola vez; resuelve con el objeto IFrameAPI. */
export function loadSpotifyIframeApi() {
  if (iframeApiPromise) return iframeApiPromise
  iframeApiPromise = new Promise((resolve, reject) => {
    const previous = window.onSpotifyIframeApiReady
    window.onSpotifyIframeApiReady = (api) => {
      previous?.(api)
      resolve(api)
    }
    const script = document.createElement('script')
    script.src = 'https://open.spotify.com/embed/iframe-api/v1'
    script.async = true
    script.onerror = () => {
      iframeApiPromise = null // se reintenta en el próximo embed
      reject(new Error('No se pudo cargar la iFrame API de Spotify'))
    }
    document.body.appendChild(script)
  })
  return iframeApiPromise
}
