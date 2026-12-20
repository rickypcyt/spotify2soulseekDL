import { useEffect } from 'react'

// Una lista con scroll propio dentro de una sección oculta (display: none) pierde su
// posición al ocultarse. Se recuerda al hacer scroll y se devuelve cuando la lista
// vuelve a tener tamaño (la sección se muestra otra vez).
export function useKeepScroll(ref) {
  useEffect(() => {
    const element = ref.current
    if (!element) return undefined
    let saved = element.scrollTop
    let visible = element.clientHeight > 0
    const onScroll = () => { if (element.clientHeight > 0) saved = element.scrollTop }
    const observer = new ResizeObserver(() => {
      const nowVisible = element.clientHeight > 0
      if (nowVisible && !visible && saved > 0) element.scrollTop = saved
      visible = nowVisible
    })
    element.addEventListener('scroll', onScroll, { passive: true })
    observer.observe(element)
    return () => {
      element.removeEventListener('scroll', onScroll)
      observer.disconnect()
    }
  }, [ref])
}
