import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { claimPlayback, releasePlayback } from '../utils/playback'
import { applyFilter, computePeaks, createDeckChain, mixerContext, readLevel, smoothSet } from './engine'

const MIXER_GROUP = 'mixer'

/**
 * Un deck del mixer: descarga la pista entera (para dibujar su onda), la reproduce
 * desde memoria (búsquedas instantáneas) y la pasa por la cadena EQ → volumen → crossfader.
 *
 * La posición no va en el estado (cambia en cada frame): se lee con `getTime()`.
 */
export function useDeck() {
  const audioRef = useRef(null)
  // El <audio> se crea una vez y vive lo que el deck.
  const getAudio = useCallback(() => {
    if (!audioRef.current) {
      const element = new Audio()
      element.preload = 'auto'
      element.preservesPitch = false // pitch como en un vinilo: más rápido = más agudo
      audioRef.current = element
    }
    return audioRef.current
  }, [])
  const [track, setTrack] = useState(null)
  const [status, setStatus] = useState('empty') // empty | loading | ready | error
  const [error, setError] = useState('')
  const [peaks, setPeaks] = useState(null)
  const [playing, setPlaying] = useState(false)
  const [duration, setDuration] = useState(0)
  const [pitch, setPitchState] = useState(0) // %
  const [volume, setVolumeState] = useState(1)
  const [eq, setEqState] = useState({ low: 0, mid: 0, high: 0 }) // dB
  const [cue, setCue] = useState(0)
  const [filter, setFilterState] = useState(0) // -1..1

  const chainRef = useRef(null)
  const params = useRef({ volume: 1, xfade: 1, filter: 0, eq: { low: 0, mid: 0, high: 0 } })
  const levelBufRef = useRef(null)
  const rateRef = useRef(1)
  const loadRef = useRef(null)
  const objectUrlRef = useRef('')

  // La cadena de audio se crea al primer uso (un AudioContext necesita un gesto del usuario).
  const ensureChain = useCallback(() => {
    if (!chainRef.current) {
      const chain = createDeckChain(getAudio())
      chain.volume.gain.value = params.current.volume
      chain.xfade.gain.value = params.current.xfade
      chain.low.gain.value = params.current.eq.low
      chain.mid.gain.value = params.current.eq.mid
      chain.high.gain.value = params.current.eq.high
      applyFilter(chain, params.current.filter)
      chainRef.current = chain
    }
    return chainRef.current
  }, [getAudio])

  useEffect(() => {
    const audio = getAudio()
    const handlers = {
      play: () => {
        claimPlayback(audio, MIXER_GROUP)
        setPlaying(true)
      },
      pause: () => setPlaying(false),
      ended: () => setPlaying(false),
      durationchange: () => setDuration(Number.isFinite(audio.duration) ? audio.duration : 0),
    }
    Object.entries(handlers).forEach(([name, fn]) => audio.addEventListener(name, fn))
    return () => {
      Object.entries(handlers).forEach(([name, fn]) => audio.removeEventListener(name, fn))
      audio.pause()
      releasePlayback(audio)
    }
  }, [getAudio])

  useEffect(() => () => {
    loadRef.current?.abort()
    if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current)
  }, [])

  const load = useCallback(async (next) => {
    if (!next?.streamUrl) return
    loadRef.current?.abort()
    const controller = new AbortController()
    loadRef.current = controller
    const audio = getAudio()
    audio.pause()
    setTrack(next)
    setStatus('loading')
    setError('')
    setPeaks(null)
    setCue(0)
    setDuration(0)
    try {
      const { context } = mixerContext()
      const response = await fetch(next.streamUrl, { signal: controller.signal })
      if (!response.ok) throw new Error(`El servidor respondió ${response.status}`)
      const data = await response.arrayBuffer()
      if (controller.signal.aborted) return
      // El blob antes de decodificar: decodeAudioData se queda con el ArrayBuffer.
      const blob = new Blob([data], { type: response.headers.get('Content-Type') || 'audio/*' })
      const decoded = await context.decodeAudioData(data)
      if (controller.signal.aborted) return
      const nextPeaks = computePeaks(decoded)
      if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current)
      objectUrlRef.current = URL.createObjectURL(blob)
      audio.src = objectUrlRef.current
      audio.playbackRate = rateRef.current
      setPeaks(nextPeaks)
      setDuration(nextPeaks.duration)
      setStatus('ready')
    } catch (err) {
      if (controller.signal.aborted) return
      setStatus('error')
      setError(err?.name === 'EncodingError' ? 'No se pudo decodificar el audio.' : err?.message || 'No se pudo cargar la pista.')
    }
  }, [getAudio])

  const play = useCallback(() => {
    if (status !== 'ready') return
    const { ctx } = ensureChain()
    if (ctx.state === 'suspended') ctx.resume()
    getAudio().play().catch(() => {})
  }, [getAudio, ensureChain, status])

  const pause = useCallback(() => getAudio().pause(), [getAudio])

  const toggle = useCallback(() => {
    if (getAudio().paused) play()
    else pause()
  }, [getAudio, play, pause])

  const seek = useCallback((time) => {
    if (status !== 'ready' || !Number.isFinite(time)) return
    const audio = getAudio()
    audio.currentTime = Math.min(Math.max(0, time), duration || audio.duration || 0)
  }, [getAudio, duration, status])

  // CUE: en pausa marca el punto; sonando, vuelve a él y se para.
  const pressCue = useCallback(() => {
    if (status !== 'ready') return
    const audio = getAudio()
    if (audio.paused) setCue(audio.currentTime)
    else {
      audio.pause()
      audio.currentTime = cue
    }
  }, [getAudio, cue, status])

  const getTime = useCallback(() => getAudio().currentTime || 0, [getAudio])

  const setPitch = useCallback((value) => {
    setPitchState(value)
    const rate = 1 + value / 100
    rateRef.current = rate
    const audio = getAudio()
    audio.defaultPlaybackRate = rate
    audio.playbackRate = rate
  }, [getAudio])

  const setVolume = useCallback((value) => {
    setVolumeState(value)
    params.current.volume = value
    const chain = chainRef.current
    if (chain) smoothSet(chain.volume.gain, value, chain.ctx)
  }, [])

  const setEq = useCallback((band, db) => {
    setEqState((prev) => ({ ...prev, [band]: db }))
    params.current.eq = { ...params.current.eq, [band]: db }
    const chain = chainRef.current
    if (chain) smoothSet(chain[band].gain, db, chain.ctx)
  }, [])

  const setFilter = useCallback((value) => {
    setFilterState(value)
    params.current.filter = value
    const chain = chainRef.current
    if (chain) applyFilter(chain, value)
  }, [])

  // Nudge: acelera o frena un momento (como empujar el plato) sin tocar el pitch.
  const bend = useCallback((amount) => {
    getAudio().playbackRate = rateRef.current * (1 + amount)
  }, [getAudio])

  // Nivel post-fader (0..1) para el vúmetro; 0 si no suena.
  const getLevel = useCallback(() => {
    const chain = chainRef.current
    if (!chain || getAudio().paused) return 0
    if (!levelBufRef.current) levelBufRef.current = new Float32Array(chain.analyser.fftSize)
    return readLevel(chain.analyser, levelBufRef.current)
  }, [getAudio])

  const setXfade = useCallback((gain) => {
    params.current.xfade = gain
    const chain = chainRef.current
    if (chain) smoothSet(chain.xfade.gain, gain, chain.ctx)
  }, [])

  return useMemo(() => ({
    track, status, error, peaks, playing, duration, pitch, volume, eq, cue, filter,
    load, play, pause, toggle, seek, pressCue, getTime, getLevel, setPitch, setVolume, setEq, setFilter, setXfade, bend,
  }), [track, status, error, peaks, playing, duration, pitch, volume, eq, cue, filter,
    load, play, pause, toggle, seek, pressCue, getTime, getLevel, setPitch, setVolume, setEq, setFilter, setXfade, bend])
}
