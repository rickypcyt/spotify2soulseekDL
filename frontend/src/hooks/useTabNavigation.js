import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { tabFromPath } from '../utils/tabs'

// Las secciones quedan montadas (ocultas) al cambiar de pestaña, así que basta con
// recordar el scroll de la ventana de cada una y devolverlo al volver.
export function useTabNavigation() {
  const [currentPath, setCurrentPath] = useState(() => window.location.pathname)
  const activeTab = tabFromPath(currentPath)
  const scrollByTab = useRef({})
  const tabRef = useRef(activeTab)

  // El navegador no debe restaurar por su cuenta en atrás/adelante: lo hacemos aquí.
  useEffect(() => {
    if ('scrollRestoration' in window.history) window.history.scrollRestoration = 'manual'
  }, [])

  // Guardar continuamente la posición de la sección visible. Se hace al hacer scroll
  // (y no justo antes de navegar) para cubrir también atrás/adelante del navegador.
  useEffect(() => {
    const onScroll = () => { scrollByTab.current[tabRef.current] = window.scrollY }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  useEffect(() => {
    const handlePopState = () => setCurrentPath(window.location.pathname)
    window.addEventListener('popstate', handlePopState)
    return () => window.removeEventListener('popstate', handlePopState)
  }, [])

  // Al cambiar de sección, volver a donde se estaba (o arriba si es la primera vez).
  useLayoutEffect(() => {
    if (tabRef.current === activeTab) return undefined
    tabRef.current = activeTab
    const target = scrollByTab.current[activeTab] || 0
    window.scrollTo({ top: target, behavior: 'instant' })
    // Si la sección aún estaba creciendo (contenido perezoso), reintentar un frame después.
    const frame = requestAnimationFrame(() => {
      if (tabRef.current === activeTab && Math.abs(window.scrollY - target) > 1) {
        window.scrollTo({ top: target, behavior: 'instant' })
      }
    })
    return () => cancelAnimationFrame(frame)
  }, [activeTab])

  const navigate = useCallback((path) => {
    // Pulsar la sección en la que ya se está sí sube arriba, como antes.
    if (path === window.location.pathname) {
      window.scrollTo({ top: 0, behavior: 'smooth' })
      return
    }
    window.history.pushState({}, '', path)
    setCurrentPath(path)
  }, [])

  return { currentPath, navigate, activeTab }
}
