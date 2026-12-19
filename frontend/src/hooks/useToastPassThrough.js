import { useEffect } from 'react'

/**
 * Al pasar el ratón por encima de un toast lo vuelve transparente y deja
 * pasar los clics a lo que hay debajo; reaparece cuando el ratón sale de su
 * área. Se calcula con la posición del ratón (no con :hover), porque con
 * pointer-events: none el toast deja de recibir el hover y parpadearía.
 * Los toasts con botón de acción («Ir a la canción») no se ocultan, para
 * poder pulsar ese botón.
 */
export default function useToastPassThrough() {
  useEffect(() => {
    let frame = 0
    let x = -1
    let y = -1

    const update = () => {
      frame = 0
      document.querySelectorAll('.Toastify__toast').forEach((el) => {
        const r = el.getBoundingClientRect()
        const inside = x >= r.left && x <= r.right && y >= r.top && y <= r.bottom
        el.classList.toggle('toast-ghost', inside && !el.querySelector('.toast-action'))
      })
    }

    const onMove = (e) => {
      x = e.clientX
      y = e.clientY
      if (!frame) frame = requestAnimationFrame(update)
    }
    const onLeave = () => {
      x = -1
      y = -1
      if (!frame) frame = requestAnimationFrame(update)
    }

    document.addEventListener('mousemove', onMove, { passive: true })
    document.documentElement.addEventListener('mouseleave', onLeave)
    return () => {
      document.removeEventListener('mousemove', onMove)
      document.documentElement.removeEventListener('mouseleave', onLeave)
      if (frame) cancelAnimationFrame(frame)
    }
  }, [])
}
