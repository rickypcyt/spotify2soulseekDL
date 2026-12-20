import { useEffect, useState } from 'react'

/**
 * Primera imagen de ``srcs`` que carga; si fallan todas, ``fallback``.
 * Sirve para portadas: la del primer track y, si no tiene, la del siguiente.
 */
export default function FallbackImage({ srcs, fallback = null, ...props }) {
  const list = (Array.isArray(srcs) ? srcs : [srcs]).filter(Boolean)
  const key = list.join('|')
  const [index, setIndex] = useState(0)
  useEffect(() => setIndex(0), [key])
  if (index >= list.length) return fallback
  return (
    <img
      key={list[index]}
      src={list[index]}
      alt=""
      loading="lazy"
      draggable={false}
      onError={() => setIndex((current) => current + 1)}
      {...props}
    />
  )
}
