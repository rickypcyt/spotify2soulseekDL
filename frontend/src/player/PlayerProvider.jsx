import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { claimPlayback, releasePlayback } from '../utils/playback'
import { PlayerStateContext, PlayerTimeContext } from './playerContext'
import { ROOT_PLAYLIST } from './buildPlaylists'
import { FILE_MOVED_EVENT, FOLDER_MOVED_EVENT } from './fileMoves'
import { TEMP_SOURCE } from '../utils/libraryView'

// Dónde está ahora mismo la canción: la playlist se busca por ruta, no por el nombre guardado,
// así sigue funcionando después de moverla a otra carpeta.
function locate(sourcePlaylists, current) {
  if (!current) return null
  const hit = (sourcePlaylists || []).find((entry) => entry.items.some((song) => song.path === current.path))
  return hit || null
}

const VOLUME_KEY = 'soulseek.player.volume'
const SHUFFLE_KEY = 'soulseek.player.shuffle'

function readFlag(key) {
  try {
    return window.localStorage.getItem(key) === '1'
  } catch {
    return false
  }
}

function readVolume() {
  try {
    const value = Number(window.localStorage.getItem(VOLUME_KEY))
    return Number.isFinite(value) && window.localStorage.getItem(VOLUME_KEY) !== null
      ? Math.min(1, Math.max(0, value))
      : 1
  } catch {
    return 1
  }
}

/**
 * Reproductor global: un único <audio> que sigue sonando al cambiar de pestaña, con una cola
 * (la playlist desde la que se empezó) y navegación anterior/siguiente.
 *
 * Una fuente (`sourceId`) es una lista de playlists: [{ name, items: [{ path, title, artist,
 * streamUrl, coverUrl }] }]. Los paneles de la app registran las suyas con `registerSource`.
 */
export default function PlayerProvider({ children }) {
  const audioRef = useRef(null)
  const [sources, setSources] = useState({})
  const [now, setNow] = useState(null) // { sourceId, playlist, path, item }
  const [playing, setPlaying] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [volume, setVolumeState] = useState(readVolume)
  const [muted, setMuted] = useState(false)
  const [shuffle, setShuffle] = useState(() => readFlag(SHUFFLE_KEY))

  const nowRef = useRef(now)
  const sourcesRef = useRef(sources)
  const shuffleRef = useRef(shuffle)
  useEffect(() => {
    nowRef.current = now
    sourcesRef.current = sources
    shuffleRef.current = shuffle
  })

  const findQueue = useCallback((sourceId, playlist) => {
    const playlists = sourcesRef.current[sourceId] || []
    return playlists.find((entry) => entry.name === playlist)?.items || []
  }, [])

  // Aleatorio de verdad: no se repite ninguna canción hasta haber sonado todas las de la
  // playlist (como barajar un mazo). `history` guarda el orden para que "anterior" vuelva atrás.
  const shuffleState = useRef({ key: null, played: new Set(), history: [] })
  const [historySize, setHistorySize] = useState(0)

  const trackShuffle = useCallback((sourceId, playlist, path, { fromHistory = false, fromPath = null } = {}) => {
    const key = `${sourceId}\u0000${playlist}`
    const state = shuffleState.current
    if (state.key !== key) {
      state.key = key
      state.played = new Set()
      state.history = []
    }
    if (!fromHistory && fromPath && fromPath !== path) state.history.push(fromPath)
    state.played.add(path)
    setHistorySize(state.history.length)
  }, [])

  const startItem = useCallback((sourceId, playlist, item, shuffleInfo) => {
    const audio = audioRef.current
    if (!audio || !item) return
    trackShuffle(sourceId, playlist, item.path, shuffleInfo)
    // `src`: la URL que de verdad tiene cargada el <audio>. No cambia aunque el archivo se
    // mueva (el servidor sigue sirviéndolo por la ruta vieja), así no se corta nada.
    setNow({ sourceId, playlist, path: item.path, item, src: item.streamUrl })
    setCurrentTime(0)
    setDuration(0)
    audio.src = item.streamUrl
    audio.play().catch(() => {})
  }, [trackShuffle])

  const play = useCallback((sourceId, playlist, path) => {
    const item = findQueue(sourceId, playlist).find((entry) => entry.path === path)
    // Elegir una canción a mano empieza una tanda nueva de aleatorio.
    shuffleState.current.key = null
    startItem(sourceId, playlist, item)
  }, [findQueue, startItem])

  // Reproduce una playlist entera: con aleatorio empieza por una canción al azar.
  const playPlaylist = useCallback((sourceId, playlist) => {
    const queue = findQueue(sourceId, playlist)
    if (!queue.length) return
    const item = shuffleRef.current ? queue[Math.floor(Math.random() * queue.length)] : queue[0]
    shuffleState.current.key = null
    startItem(sourceId, playlist, item)
  }, [findQueue, startItem])

  const pickShuffled = useCallback((queue, currentPath) => {
    const state = shuffleState.current
    let pool = queue.filter((entry) => !state.played.has(entry.path))
    if (!pool.length) {
      // Ya sonaron todas: se baraja de nuevo, sin repetir la que acaba de sonar.
      state.played = new Set([currentPath])
      pool = queue.filter((entry) => entry.path !== currentPath)
    }
    return pool.length ? pool[Math.floor(Math.random() * pool.length)] : null
  }, [])

  const step = useCallback((direction) => {
    const current = nowRef.current
    if (!current) return false
    const home = locate(sourcesRef.current[current.sourceId], current)
    const playlist = home ? home.name : current.playlist
    const queue = findQueue(current.sourceId, playlist)
    const index = queue.findIndex((entry) => entry.path === current.path)
    if (index < 0) return false
    if (shuffleRef.current && queue.length > 1) {
      const state = shuffleState.current
      const key = `${current.sourceId}\u0000${playlist}`
      if (state.key !== key) {
        state.key = key
        state.played = new Set([current.path])
        state.history = []
      }
      if (direction < 0) {
        const paths = new Set(queue.map((entry) => entry.path))
        while (state.history.length) {
          const back = state.history.pop()
          const target = paths.has(back) && queue.find((entry) => entry.path === back)
          if (target) {
            startItem(current.sourceId, playlist, target, { fromHistory: true })
            return true
          }
        }
        setHistorySize(0)
        return false
      }
      const target = pickShuffled(queue, current.path)
      if (!target) return false
      startItem(current.sourceId, playlist, target, { fromPath: current.path })
      return true
    }
    const target = queue[index + direction]
    if (!target) return false
    startItem(current.sourceId, playlist, target)
    return true
  }, [findQueue, startItem, pickShuffled])

  const next = useCallback(() => step(1), [step])

  const prev = useCallback(() => {
    const audio = audioRef.current
    // Como en Spotify: pasados unos segundos, "anterior" reinicia la canción.
    if (audio && audio.currentTime > 3) {
      audio.currentTime = 0
      return
    }
    step(-1)
  }, [step])

  const toggle = useCallback(() => {
    const audio = audioRef.current
    if (!audio || !nowRef.current) return
    if (audio.paused) audio.play().catch(() => {})
    else audio.pause()
  }, [])

  const seek = useCallback((time) => {
    const audio = audioRef.current
    if (!audio || !Number.isFinite(time)) return
    audio.currentTime = time
    setCurrentTime(time)
  }, [])

  const stop = useCallback(() => {
    const audio = audioRef.current
    if (audio) {
      audio.pause()
      audio.removeAttribute('src')
      audio.load()
    }
    setNow(null)
    setPlaying(false)
    setCurrentTime(0)
    setDuration(0)
  }, [])

  const setVolume = useCallback((value) => {
    setVolumeState(value)
    setMuted(value === 0)
    try {
      window.localStorage.setItem(VOLUME_KEY, String(value))
    } catch {
      // sin almacenamiento: el volumen solo dura esta sesión
    }
  }, [])

  const toggleMute = useCallback(() => setMuted((value) => !value), [])

  const toggleShuffle = useCallback(() => {
    setShuffle((value) => {
      const next = !value
      try {
        window.localStorage.setItem(SHUFFLE_KEY, next ? '1' : '0')
      } catch {
        // sin almacenamiento: solo dura esta sesión
      }
      return next
    })
  }, [])

  // Cada fuente puede registrar cómo mover sus archivos (la biblioteca local).
  const movers = useRef({})
  const registerMover = useCallback((sourceId, fn) => {
    movers.current[sourceId] = fn
  }, [])
  // La ruta nueva de la canción que suena llega por el aviso de movimiento (ver abajo).
  const moveFile = useCallback((sourceId, path, folder) => {
    const fn = movers.current[sourceId]
    if (fn) fn({ dir: 'downloads', path }, folder)
  }, [])

  // Si la canción que suena se mueve o renombra (desde cualquier sitio), se sigue su nueva
  // ruta sin tocar el <audio>: la reproducción, el seek y la onda continúan igual.
  useEffect(() => {
    const relocate = (prev, path) => {
      const folder = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : ''
      return { ...prev, sourceId: 'library', path, playlist: folder || ROOT_PLAYLIST, item: { ...prev.item, path } }
    }
    const onFile = (event) => {
      const { dir, from, to } = event.detail || {}
      setNow((prev) => {
        if (!prev || prev.path !== from) return prev
        const sourceDir = prev.sourceId === 'library' ? 'downloads' : prev.sourceId === TEMP_SOURCE ? 'previews' : null
        return sourceDir === dir ? relocate(prev, to) : prev
      })
    }
    const onFolder = (event) => {
      const { from, to } = event.detail || {}
      setNow((prev) => {
        if (!prev || prev.sourceId !== 'library' || !prev.path.startsWith(`${from}/`)) return prev
        return relocate(prev, to + prev.path.slice(from.length))
      })
    }
    window.addEventListener(FILE_MOVED_EVENT, onFile)
    window.addEventListener(FOLDER_MOVED_EVENT, onFolder)
    return () => {
      window.removeEventListener(FILE_MOVED_EVENT, onFile)
      window.removeEventListener(FOLDER_MOVED_EVENT, onFolder)
    }
  }, [])

  const registerSource = useCallback((sourceId, playlists) => {
    setSources((prev) => (prev[sourceId] === playlists ? prev : { ...prev, [sourceId]: playlists }))
  }, [])

  // Eventos del <audio>
  useEffect(() => {
    const audio = audioRef.current
    if (!audio) return undefined
    const handlers = {
      play: () => {
        claimPlayback(audio)
        setPlaying(true)
      },
      pause: () => setPlaying(false),
      ended: () => {
        if (!step(1)) setPlaying(false)
      },
      timeupdate: () => setCurrentTime(audio.currentTime),
      loadedmetadata: () => setDuration(Number.isFinite(audio.duration) ? audio.duration : 0),
      durationchange: () => setDuration(Number.isFinite(audio.duration) ? audio.duration : 0),
    }
    Object.entries(handlers).forEach(([name, fn]) => audio.addEventListener(name, fn))
    return () => {
      Object.entries(handlers).forEach(([name, fn]) => audio.removeEventListener(name, fn))
      releasePlayback(audio)
    }
  }, [step])

  useEffect(() => {
    if (audioRef.current) audioRef.current.volume = volume
  }, [volume])

  useEffect(() => {
    if (audioRef.current) audioRef.current.muted = muted
  }, [muted])

  // Cola derivada: la posición se recalcula por ruta, así sobrevive a que la biblioteca cambie.
  // La playlist se resuelve por la ruta actual: si la canción se movió, la cola sigue su nueva carpeta.
  const home = useMemo(() => (now ? locate(sources[now.sourceId], now) : null), [now, sources])
  const nowResolved = useMemo(
    () => (now ? { ...now, playlist: home ? home.name : now.playlist } : null),
    [now, home],
  )
  const queue = useMemo(
    () => (nowResolved ? (sources[nowResolved.sourceId] || []).find((entry) => entry.name === nowResolved.playlist)?.items || [] : []),
    [nowResolved, sources],
  )
  const index = now ? queue.findIndex((entry) => entry.path === now.path) : -1
  const item = now ? (index >= 0 ? queue[index] : now.item) : null
  const hasPrev = shuffle && queue.length > 1 ? historySize > 0 : index > 0
  const hasNext = index >= 0 && (shuffle ? queue.length > 1 : index < queue.length - 1)

  // Teclas multimedia y pantalla de bloqueo
  useEffect(() => {
    if (!('mediaSession' in navigator)) return undefined
    if (!item) {
      navigator.mediaSession.metadata = null
      return undefined
    }
    navigator.mediaSession.metadata = new window.MediaMetadata({
      title: item.title,
      artist: item.artist || '',
      album: now?.playlist || '',
      artwork: item.coverUrl ? [{ src: new URL(item.coverUrl, window.location.href).href }] : [],
    })
    return undefined
  }, [item, now?.playlist])

  useEffect(() => {
    if (!('mediaSession' in navigator)) return undefined
    const session = navigator.mediaSession
    session.playbackState = now ? (playing ? 'playing' : 'paused') : 'none'
    session.setActionHandler('play', toggle)
    session.setActionHandler('pause', toggle)
    session.setActionHandler('previoustrack', hasPrev ? prev : null)
    session.setActionHandler('nexttrack', hasNext ? next : null)
    return () => {
      ;['play', 'pause', 'previoustrack', 'nexttrack'].forEach((name) => session.setActionHandler(name, null))
    }
  }, [now, playing, hasPrev, hasNext, toggle, prev, next])

  const actions = useMemo(
    () => ({ play, playPlaylist, toggle, next, prev, seek, stop, setVolume, toggleMute, toggleShuffle, registerSource, registerMover, moveFile }),
    [play, playPlaylist, toggle, next, prev, seek, stop, setVolume, toggleMute, toggleShuffle, registerSource, registerMover, moveFile],
  )

  const state = useMemo(
    () => ({ now: nowResolved, item, index, queue, sources, playing, volume, muted, shuffle, hasPrev, hasNext, actions }),
    [nowResolved, item, index, queue, sources, playing, volume, muted, shuffle, hasPrev, hasNext, actions],
  )
  const time = useMemo(() => ({ currentTime, duration }), [currentTime, duration])

  return (
    <PlayerStateContext.Provider value={state}>
      <PlayerTimeContext.Provider value={time}>
        <audio ref={audioRef} preload="auto" />
        {children}
      </PlayerTimeContext.Provider>
    </PlayerStateContext.Provider>
  )
}
