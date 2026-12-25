import { FileUp, ListMusic, Search } from 'lucide-react'
import { FONT_MONO } from '../constants'
import RecommendConfig from './RecommendConfig'
import { isSoundcloudShortLink, parseExternalPlaylist } from '../utils/externalPlaylist'

// Buscador de las secciones con pestañas: playlist de Spotify o búsqueda directa en Soulseek.
// El modo lo da la sección de la barra superior (provider).
export default function SourceInput({
  provider,
  url,
  onUrlChange,
  loading,
  onSubmit,
  onLoadSpotifyPlaylists,
  onImportList,
  spotifyAuthStatus,
  recommendProps,
}) {
  const isSpotify = provider === 'spotify'
  const spotifyReady = spotifyAuthStatus === 'authenticated'
  const isLink = /(^spotify:)|(spotify\.com\/)|(spotify\.link\/)/i.test((url || '').trim())
    || Boolean(parseExternalPlaylist(url)) || isSoundcloudShortLink(url)

  const inputClass = 'w-full rounded-lg border border-line bg-bg px-3.5 py-3 text-sm text-fg placeholder-dim outline-none transition-colors focus:border-accent/70'
  const submitClass = 'whitespace-nowrap rounded-lg bg-[#FFFFFF] px-6 py-3 text-sm font-medium text-surface transition-colors hover:bg-fg disabled:cursor-not-allowed disabled:opacity-50'

  return (
    <section className="float-card mb-4 rounded-xl p-4">
      <div className="mb-4 flex items-center gap-3">
        <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-line text-accent">
          {isSpotify ? <ListMusic size={18} /> : <Search size={18} />}
        </span>
        <div>
          <h2 className="text-lg font-semibold text-fg">{isSpotify ? 'Playlists' : 'Buscar en Soulseek'}</h2>
          <p className="text-sm text-muted">
            {isSpotify
              ? 'Pega el enlace de una playlist de Spotify, YouTube o SoundCloud, o escribe una canción para buscarla en Soulseek.'
              : 'Escribe lo que quieras y búscalo directamente en Soulseek.'}
          </p>
        </div>
      </div>

      <form onSubmit={onSubmit} className="flex flex-col gap-3 sm:flex-row">
        {isSpotify && (
          <button
            type="button"
            onClick={onLoadSpotifyPlaylists}
            disabled={!spotifyReady}
            title={spotifyReady ? 'Elegir una de tus playlists de Spotify' : 'Conecta Spotify desde Configuración primero'}
            className="flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-accent/40 bg-accent/10 px-5 py-3 text-sm font-medium text-accent transition-colors hover:bg-accent/20 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <ListMusic size={16} />
            Mis playlists
          </button>
        )}
        {isSpotify && (
          <button
            type="button"
            onClick={onImportList}
            title="Pegar una lista de canciones o cargar un CSV, sin Spotify"
            className="flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-line px-5 py-3 text-sm font-medium text-fg transition-colors hover:bg-line"
          >
            <FileUp size={16} />
            Importar lista
          </button>
        )}
        <input
          type="text"
          value={url}
          onChange={(e) => onUrlChange(e.target.value)}
          placeholder={isSpotify ? 'Enlace de una playlist, o artista - canción' : 'artista - canción'}
          className={inputClass}
          style={{ fontFamily: FONT_MONO }}
          id="source-input"
          autoFocus
        />
        <button type="submit" disabled={loading} className={submitClass}>
          {loading ? 'Buscando…' : isSpotify && isLink ? 'Cargar playlist' : 'Buscar'}
        </button>
      </form>

      {isSpotify && !spotifyReady && (
        <div className="mt-3 rounded-lg border border-line bg-bg px-3.5 py-3 text-sm text-muted">
          <p className="font-medium text-fg">¿No tienes Spotify Premium?</p>
          <p className="mt-1">
            Spotify lo exige para conectar tus playlists y cargar sus enlaces. Sin Premium puedes:
          </p>
          <ul className="mt-1.5 list-disc space-y-1 pl-5">
            <li>
              <button type="button" onClick={onImportList} className="text-accent underline underline-offset-2 hover:text-fg">Importar una lista</button>
              {' '}pegando tus canciones o cargando un CSV.
            </li>
            <li>Pegar aquí arriba el enlace de una playlist de YouTube o SoundCloud.</li>
            <li>Escribir artista y canción para buscarla en Soulseek.</li>
          </ul>
          <p className="mt-2 text-xs">Si tienes Premium, conecta Spotify desde Configuración.</p>
        </div>
      )}

      {recommendProps && <RecommendConfig {...recommendProps} />}
    </section>
  )
}
