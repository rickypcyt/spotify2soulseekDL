import { useEffect } from 'react'
import { toast } from 'react-toastify'
import { loginToSpotify, setSpotifyLoginState, spotifyLoginState, whenSpotifyLoginAvailable } from '../utils/spotifyLogin'

const TOAST_ID = 'spotify-embed-login'

function PromptToast({ closeToast }) {
  const login = async () => {
    closeToast?.()
    if (await loginToSpotify()) toast.success('Sesión de Spotify iniciada: los reproductores ya muestran la canción entera.')
  }
  const never = () => {
    setSpotifyLoginState('skip')
    closeToast?.()
  }
  return (
    <div className="space-y-1.5 text-sm">
      <p className="font-semibold">Inicia sesión en Spotify</p>
      <p className="text-xs leading-relaxed opacity-80">
        Sirve para escuchar la <strong>canción entera</strong> en los reproductores de Spotify de cada tarjeta
        (sin sesión, solo 30 segundos). Se abre la página oficial de Spotify en una ventana de la app.
      </p>
      <div className="flex flex-wrap items-center gap-3 pt-1">
        <button type="button" onClick={login} className="btn-primary !px-3 !py-1 text-xs">
          Iniciar sesión
        </button>
        <button type="button" onClick={never} className="text-xs underline opacity-80 hover:opacity-100">
          No volver a preguntar
        </button>
      </div>
    </div>
  )
}

/**
 * Al abrir la app de escritorio, si nunca se inició sesión en Spotify (ni se eligió
 * «No volver a preguntar»), lo propone una vez por arranque. ``ready``: cuando ya no
 * hay otro diálogo delante (el asistente de bienvenida ya lo pregunta).
 */
export default function SpotifyLoginPrompt({ ready }) {
  useEffect(() => {
    if (!ready || spotifyLoginState()) return undefined
    let alive = true
    whenSpotifyLoginAvailable().then((available) => {
      if (!alive || !available || spotifyLoginState()) return
      toast.info(({ closeToast }) => <PromptToast closeToast={closeToast} />, {
        toastId: TOAST_ID,
        autoClose: false,
        icon: false,
      })
    })
    return () => { alive = false }
  }, [ready])
  return null
}
