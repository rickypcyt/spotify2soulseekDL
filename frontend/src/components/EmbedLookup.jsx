import { useCallback, useEffect, useRef, useState } from 'react'
import { requestJson } from '../api/client'

// Búsquedas («origen|texto» → promesa del primer resultado), compartidas por todas las
// listas. Guardar la promesa deja reutilizar una búsqueda que aún está en marcha.
const resultCache = new Map()

// Origen de los reproductores: conectar antes (DNS + TLS) ahorra tiempo al abrirlos.
const PRECONNECT = {
  youtube: ['https://www.youtube-nocookie.com', 'https://www.youtube.com', 'https://i.ytimg.com', 'https://www.google.com'],
  soundcloud: ['https://w.soundcloud.com', 'https://api-widget.soundcloud.com'],
}
const preconnected = new Set()
function preconnect(source) {
  if (preconnected.has(source) || typeof document === 'undefined') return
  preconnected.add(source)
  for (const href of PRECONNECT[source] || []) {
    const link = document.createElement('link')
    link.rel = 'preconnect'
    link.href = href
    link.crossOrigin = ''
    document.head.appendChild(link)
  }
}

function cacheKeyOf(source, text) {
  return `${source}|${String(text || '').trim().toLowerCase()}`
}

// Pocas búsquedas a la vez: una carpeta puede pedir muchas de golpe y YouTube limita.
const MAX_CONCURRENT = 3
let running = 0
const waiting = []
function limited(task) {
  return new Promise((resolve, reject) => {
    const start = () => {
      running += 1
      task().then(resolve, reject).finally(() => {
        running -= 1
        waiting.shift()?.()
      })
    }
    if (running < MAX_CONCURRENT) start()
    else waiting.push(start)
  })
}

/** Busca (o reutiliza) el primer resultado. Rechaza con un mensaje si no hay. */
export function findFirst(source, text) {
  const query = String(text || '').trim()
  const key = cacheKeyOf(source, query)
  if (!resultCache.has(key)) {
    const promise = limited(() => requestJson(`${SOURCES[source].endpoint}?q=${encodeURIComponent(query)}`))
      .then((data) => {
        const item = (data.results || [])[0]
        if (!item) throw new Error(`«${query}» no aparece en ${SOURCES[source].label}.`)
        return item
      })
    // Un fallo no se recuerda: se puede volver a intentar.
    promise.catch(() => resultCache.delete(key))
    resultCache.set(key, promise)
  }
  return resultCache.get(key)
}

/** Al pasar el ratón por el botón: empieza a buscar y a conectar antes del clic. */
export function prefetchEmbed(source, text) {
  preconnect(source)
  if (String(text || '').trim()) findFirst(source, text).catch(() => {})
}

const SOURCES = {
  youtube: {
    label: 'YouTube',
    endpoint: '/api/youtube/search',
    active: 'border-red-400/60 bg-red-400/10 text-red-300',
    idle: 'hover:border-red-400/50 hover:text-red-300',
    embedUrl: (item) => {
      const id = String(item.url || '').match(/(?:[?&]v=|youtu\.be\/|shorts\/|embed\/)([\w-]{11})/)?.[1] || item.id
      return `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0`
    },
    height: 'aspect-video',
    // Centrado y con ancho máximo (560 px, tamaño estándar de YouTube): a todo el
    // ancho de la card quedaba gigante y a 280 px, demasiado pequeño.
    frameWrap: 'mx-auto w-full max-w-[560px]',
  },
  soundcloud: {
    label: 'SoundCloud',
    endpoint: '/api/soundcloud/search',
    active: 'border-orange-400/60 bg-orange-400/10 text-orange-300',
    idle: 'hover:border-orange-400/50 hover:text-orange-300',
    embedUrl: (item) =>
      `https://w.soundcloud.com/player/?url=${encodeURIComponent(item.url)}&auto_play=true&visual=false&show_comments=false&color=%23ff5500`,
    height: 'h-[166px]',
  },
}

/**
 * Como useSpotifyLookups pero para YouTube y SoundCloud: busca «artista título»
 * y abre el reproductor del primer resultado.
 * Devuelve { lookups: { [clave]: { [origen]: { status, item, error } } }, toggle(clave, origen, texto) }.
 */
export function useEmbedLookups() {
  const [lookups, setLookups] = useState({})
  const lookupsRef = useRef(lookups)
  lookupsRef.current = lookups

  const toggle = useCallback(async (key, source, text) => {
    const setEntry = (value) => setLookups((previous) => {
      const forKey = { ...(previous[key] || {}) }
      if (value === undefined) delete forKey[source]
      else forKey[source] = value
      return { ...previous, [key]: forKey }
    })
    if (lookupsRef.current[key]?.[source]) {
      setEntry(undefined)
      return
    }
    const query = String(text || '').trim()
    if (!query) {
      setEntry({ status: 'error', error: 'No se pudo sacar el nombre del archivo.' })
      return
    }
    preconnect(source)
    setEntry({ status: 'loading' })
    // Si se cerró mientras buscaba, no se vuelve a abrir al llegar la respuesta.
    const update = (value) => setLookups((previous) => (
      previous[key]?.[source] ? { ...previous, [key]: { ...previous[key], [source]: value } } : previous
    ))
    try {
      const item = await findFirst(source, query)
      update({ status: 'ok', item })
    } catch (error) {
      update({ status: 'error', error: error.message || `${SOURCES[source].label} no respondió.` })
    }
  }, [])

  return { lookups, toggle }
}

/** Botón «YouTube» / «SoundCloud» de una fila: abre o cierra su reproductor. */
export function EmbedLookupButton({ source, lookup, onToggle, prefetchText }) {
  const config = SOURCES[source]
  return (
    <button
      type="button"
      onClick={onToggle}
      onMouseEnter={prefetchText ? () => prefetchEmbed(source, prefetchText) : undefined}
      onFocus={prefetchText ? () => prefetchEmbed(source, prefetchText) : undefined}
      aria-pressed={Boolean(lookup)}
      title={lookup ? `Cerrar el reproductor de ${config.label}` : `Buscar la canción en ${config.label} y escucharla ahí`}
      className={`rounded border px-2 py-1 text-[10px] font-medium transition-colors ${lookup ? config.active : `border-line text-muted ${config.idle}`}`}
    >
      {lookup?.status === 'loading' ? 'Buscando…' : config.label}
    </button>
  )
}

/** Debajo de la fila: el resultado encontrado con su reproductor, o por qué no lo hay. */
export function EmbedLookupPanel({ source, lookup, onOpenSearch }) {
  if (lookup?.status === 'error') {
    return <p className="mt-2 text-[11px] text-amber-300">{lookup.error}</p>
  }
  if (lookup?.status !== 'ok') return null
  const config = SOURCES[source]
  const { item } = lookup
  return (
    <div className="mt-2">
      <div className="mb-1 flex items-center gap-2">
        <p className="min-w-0 flex-1 truncate text-[10.5px] text-muted" title={`Primer resultado en ${config.label}`}>
          {config.label}: {[item.channel, item.title].filter(Boolean).join(' — ')}
        </p>
        {onOpenSearch && (
          <button
            type="button"
            onClick={onOpenSearch}
            title={`Ver todos los resultados en ${config.label} para elegir otro o descargarlo`}
            className="shrink-0 text-[10.5px] text-muted underline-offset-2 hover:text-fg hover:underline"
          >
            más resultados / descargar
          </button>
        )}
      </div>
      <div className={config.frameWrap || ''}>
        <iframe
          title={`${config.label}: ${item.title || ''}`}
          src={config.embedUrl(item)}
          className={`w-full rounded-lg border-0 ${config.height}`}
          allow="autoplay; encrypted-media; picture-in-picture"
          allowFullScreen
        />
      </div>
    </div>
  )
}

/**
 * Reproductor de YouTube que se busca solo (cuando la canción no está en Spotify).
 * Primero enseña la miniatura y carga el reproductor de YouTube (pesado) al darle play.
 */
export function YouTubeAutoEmbed({ text, onOpenSearch, reason = 'No está en Spotify', reasonTitle }) {
  const [state, setState] = useState({ status: 'loading' })
  const [playing, setPlaying] = useState(false)

  useEffect(() => {
    let cancelled = false
    const query = String(text || '').trim()
    setPlaying(false)
    if (!query) {
      setState({ status: 'error', error: 'No se pudo sacar el nombre del archivo.' })
      return undefined
    }
    setState({ status: 'loading' })
    findFirst('youtube', query).then(
      (item) => { if (!cancelled) setState({ status: 'ok', item }) },
      (error) => { if (!cancelled) setState({ status: 'error', error: error.message || 'YouTube no respondió.' }) },
    )
    return () => { cancelled = true }
  }, [text])

  if (state.status === 'loading') {
    return <p className="mt-2 text-[10.5px] text-muted" title={reasonTitle}>{reason} · buscando en YouTube…</p>
  }
  if (state.status === 'error') {
    return <p className="mt-2 text-[11px] text-amber-300" title={reasonTitle}>{reason} · {state.error}</p>
  }
  const { item } = state
  const config = SOURCES.youtube
  return (
    <div className="mt-2">
      <div className="mb-1 flex items-center gap-2">
        <p className="min-w-0 flex-1 truncate text-[10.5px] text-muted" title={`${reasonTitle || reason}: primer resultado en YouTube`}>
          YouTube: {[item.channel, item.title].filter(Boolean).join(' — ')}
        </p>
        {onOpenSearch && (
          <button
            type="button"
            onClick={onOpenSearch}
            title="Ver todos los resultados en YouTube para elegir otro o descargarlo"
            className="shrink-0 text-[10.5px] text-muted underline-offset-2 hover:text-fg hover:underline"
          >
            más resultados
          </button>
        )}
      </div>
      <div className={config.frameWrap}>
        {playing ? (
          <iframe
            title={`YouTube: ${item.title || ''}`}
            src={config.embedUrl(item)}
            className={`w-full rounded-lg border-0 ${config.height}`}
            allow="autoplay; encrypted-media; picture-in-picture"
            allowFullScreen
          />
        ) : (
          <button
            type="button"
            onMouseEnter={() => preconnect('youtube')}
            onClick={() => { preconnect('youtube'); setPlaying(true) }}
            title="Reproducir en YouTube"
            className="group relative block w-full overflow-hidden rounded-lg border border-line aspect-video"
          >
            <img src={item.thumbnail} alt="" loading="lazy" className="h-full w-full object-cover opacity-80 transition-opacity group-hover:opacity-100" />
            <span className="absolute inset-0 flex items-center justify-center">
              <span className="flex h-9 w-12 items-center justify-center rounded-lg bg-red-600/90 text-white shadow">▶</span>
            </span>
          </button>
        )}
      </div>
    </div>
  )
}
