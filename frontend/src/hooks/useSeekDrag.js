import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * Barra de progreso sin tirones: mientras se arrastra solo se mueve la posición
 * visual y el audio salta una única vez al soltar. Así no se lanzan decenas de
 * seeks (y peticiones Range al backend) por cada píxel del arrastre.
 * Con teclado (sin puntero) el salto es inmediato.
 */
export default function useSeekDrag(currentTime, onSeek) {
  const [dragTime, setDragTime] = useState(null)
  const draggingRef = useRef(false)
  const dragValueRef = useRef(null)
  const onSeekRef = useRef(onSeek)

  useEffect(() => {
    onSeekRef.current = onSeek
  })

  const finish = useCallback(() => {
    if (!draggingRef.current) return
    draggingRef.current = false
    const value = dragValueRef.current
    dragValueRef.current = null
    if (value !== null) onSeekRef.current?.(value)
    setDragTime(null)
  }, [])

  // El puntero puede soltarse fuera de la barra.
  useEffect(() => {
    window.addEventListener('pointerup', finish)
    window.addEventListener('pointercancel', finish)
    return () => {
      window.removeEventListener('pointerup', finish)
      window.removeEventListener('pointercancel', finish)
    }
  }, [finish])

  const onChange = useCallback((event) => {
    const value = Number(event.target.value)
    if (!Number.isFinite(value)) return
    if (draggingRef.current) {
      dragValueRef.current = value
      setDragTime(value)
    } else {
      onSeekRef.current?.(value)
    }
  }, [])

  const onPointerDown = useCallback(() => {
    draggingRef.current = true
  }, [])

  return {
    shownTime: dragTime ?? currentTime,
    rangeProps: { onPointerDown, onPointerUp: finish, onChange },
  }
}
