import { StrictMode } from 'react'
import { ConfirmProvider } from './components/ConfirmDialog.jsx'
import ErrorBoundary from './components/ErrorBoundary.jsx'
import AgentGate from './components/AgentGate.jsx'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/inter/opsz.css'
import './index.css'
import App from './App.jsx'
import Landing from './components/Landing.jsx'
import PlayerProvider from './player/PlayerProvider.jsx'
import { APP_BASE, isAppPath } from './utils/tabs'
import { installExclusivePlayback } from './player/exclusivePlayback'

// Solo suena una cosa a la vez (reproductor, previews y embeds de Spotify).
installExclusivePlayback()

// Enlaces de emparejamiento de versiones anteriores del programa llegaban a la raíz.
if (!isAppPath(window.location.pathname) && window.location.hash.includes('pair=')) {
  window.history.replaceState(null, '', `${APP_BASE}/${window.location.hash}`)
}

// F11 en la ventana propia (WebView2 no lo trae): pantalla completa de la ventana.
// En el navegador no hay window.pywebview y F11 funciona como siempre.
window.addEventListener('keydown', (event) => {
  if (event.key !== 'F11') return
  const api = window.pywebview?.api
  if (!api?.toggle_fullscreen) return
  event.preventDefault()
  api.toggle_fullscreen()
})

const app = (
  <AgentGate>
    <ConfirmProvider>
      <PlayerProvider>
        <App />
      </PlayerProvider>
    </ConfirmProvider>
  </AgentGate>
)

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <ErrorBoundary>
      {isAppPath(window.location.pathname) ? app : <Landing />}
    </ErrorBoundary>
  </StrictMode>,
)
