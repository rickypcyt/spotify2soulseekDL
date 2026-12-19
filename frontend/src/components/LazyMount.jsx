import { useEffect, useRef, useState } from 'react'

// Un observador por contenedor con scroll (y no uno por tarjeta): con cientos
// de pistas, cientos de observadores cuestan más que uno compartido.
const observers = new Map() // root (o null = ventana) → { observer, callbacks }

function scrollParentOf(element) {
  let node = element.parentElement
  while (node && node !== document.body) {
    const { overflowY } = window.getComputedStyle(node)
    if (overflowY === 'auto' || overflowY === 'scroll') return node
    node = node.parentElement
  }
  return null
}

function observe(element, onVisible, margin) {
  const root = scrollParentOf(element)
  const id = `${margin}`
  let entry = observers.get(root)?.[id]
  if (!entry) {
    const callbacks = new Map()
    const observer = new IntersectionObserver((records) => {
      records.forEach((record) => {
        if (record.isIntersecting) callbacks.get(record.target)?.()
      })
    }, { root, rootMargin: `${margin}px 0px` })
    entry = { observer, callbacks }
    observers.set(root, { ...(observers.get(root) || {}), [id]: entry })
  }
  entry.callbacks.set(element, onVisible)
  entry.observer.observe(element)
  return () => {
    entry.callbacks.delete(element)
    entry.observer.unobserve(element)
  }
}

/**
 * Monta sus hijos solo cuando se acercan a la vista (``margin`` px antes) y ya no
 * los desmonta: el scroll queda fluido con listas largas y no se cortan previews
 * ni reproductores al alejarse. Mientras tanto reserva ``placeholderHeight``.
 */
export default function LazyMount({ children, eager = false, margin = 900, placeholderHeight = 150 }) {
  const ref = useRef(null)
  const [mounted, setMounted] = useState(eager)

  useEffect(() => {
    if (mounted || !ref.current) return undefined
    if (typeof IntersectionObserver === 'undefined') {
      setMounted(true)
      return undefined
    }
    return observe(ref.current, () => setMounted(true), margin)
  }, [mounted, margin])

  if (mounted) return children
  return <div ref={ref} aria-hidden="true" className="rounded-lg border border-line bg-surface/40" style={{ height: placeholderHeight }} />
}
