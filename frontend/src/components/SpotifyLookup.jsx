import { useCallback, useRef, useState } from 'react'
import SpotifyEmbed from './SpotifyEmbed'
import { requestJson } from '../api/client'
import { spotifyGuessFor } from '../utils/resultFormat'

// Coincidencias ya buscadas (artista/título → track), compartidas por todas las listas.
const matchCache = new Map()

/**
 * Estado del botón «Spotify» de cada archivo de Soulseek: busca la canción en Spotify
 * (por artista y título sacados del nombre) y abre su embed.
 * Devuelve { lookups: { [clave]: { status, data, error } }, toggle(clave, rutaArchivo) }.
 */
export function useSpotifyLookups() {
  const [lookups, setLookups] = useState({})
  const lookupsRef = useRef(lookups)
  lookupsRef.current = lookups

  const toggle = useCallback(async (key, filename) => {
    if (lookupsRef.current[key]) {
      setLookups(({ [key]: _closed, ...rest }) => rest)
      return
    }
    const set = (value) => setLookups((previous) => ({ ...previous, [key]: value }))
    // Si se cerró mientras buscaba, no se vuelve a abrir al llegar la respuesta.
    const update = (value) => setLookups((previous) => (previous[key] ? { ...previous, [key]: value } : previous))
    const guess = spotifyGuessFor(filename || '')
    if (!guess) {
      set({ status: 'error', error: 'No se pudo sacar el nombre del archivo.' })
      return
    }
    const cacheKey = `${guess.artist}\u001f${guess.title}\u001f${guess.artistGuess}`
    if (matchCache.has(cacheKey)) {
      set({ status: 'ok', data: matchCache.get(cacheKey) })
      return
    }
    set({ status: 'loading' })
    try {
      const params = new URLSearchParams({ artist: guess.artist || '', title: guess.title })
      if (guess.artistGuess) params.set('artist_guess', '1')
      const data = await requestJson(`/api/spotify/find-track?${params}`)
      matchCache.set(cacheKey, data)
      update({ status: 'ok', data })
    } catch (error) {
      update({ status: 'error', error: error.message || 'No se encontró en Spotify.' })
    }
  }, [])

  return { lookups, toggle }
}

/** Botón «Spotify» de una fila: abre o cierra el embed. */
export function SpotifyLookupButton({ lookup, onToggle }) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={Boolean(lookup)}
      title={lookup ? 'Cerrar el reproductor de Spotify' : 'Buscar la canción en Spotify y escucharla ahí'}
      className={`rounded border px-2 py-1 text-[10px] font-medium transition-colors ${lookup
        ? 'border-[#1DB954]/60 bg-[#1DB954]/10 text-[#1DB954]'
        : 'border-line text-muted hover:border-[#1DB954]/50 hover:text-[#1DB954]'}`}
    >
      {lookup?.status === 'loading' ? 'Buscando…' : 'Spotify'}
    </button>
  )
}

/** Debajo de la fila: la coincidencia encontrada con su embed, o por qué no la hay. */
export function SpotifyLookupPanel({ lookup }) {
  if (lookup?.status === 'error') {
    return <p className="mt-2 text-[11px] text-amber-300">{lookup.error}</p>
  }
  if (lookup?.status !== 'ok') return null
  const { data } = lookup
  return (
    <div className="mt-2">
      <p className="mb-1 truncate text-[10.5px] text-muted" title="Coincidencia encontrada en Spotify">
        Spotify: {[data.artists, data.track_name].filter(Boolean).join(' — ')}
      </p>
      {!data.exact && (
        <p className="mb-1 text-[10.5px] text-amber-300">Esta versión no está en Spotify: suena la original.</p>
      )}
      {!data.artist_verified && (
        <p className="mb-1 text-[10.5px] text-amber-300">Coincide el título, pero el artista no está confirmado.</p>
      )}
      <SpotifyEmbed
        trackId={data.track_key}
        spotifyUrl={`https://open.spotify.com/track/${data.track_key}`}
        open
      />
    </div>
  )
}
