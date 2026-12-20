"""Spotify OAuth orchestration with a persistent loopback callback server."""

from __future__ import annotations

import html
import re
import secrets
import threading
import time
import unicodedata
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import TYPE_CHECKING
from urllib.parse import parse_qs, urlparse

import spotipy
from spotipy.cache_handler import MemoryCacheHandler
from spotipy.oauth2 import SpotifyClientCredentials

from backend.audio_tags import remixer_from_title
from backend.paths import data_dir
from backend.spotify_to_csv import LocalSpotifyOAuth, parse_spotify_id

if TYPE_CHECKING:
    from backend.runtime import RuntimeState

PENDING_AUTH_TIMEOUT_S = 600


def _callback_page(title: str, detail: str) -> bytes:
    return f"""<html>
<script>
window.open('', '_self'); window.close()
</script>
<body>
<h1>{html.escape(title)}</h1>
<p>{html.escape(detail)}</p>
<p>Si esta pestaña no se cierra automáticamente, puedes cerrarla de forma segura.</p>
<button class="closeButton" style="cursor: pointer" onclick="window.close();">
Cerrar ventana
</button>
</body>
</html>""".encode("utf-8")



_MOSAIC_SIZE = re.compile(r"^(https://mosaic\.scdn\.co/)(\d+)(/)")


def best_image_url(images: list[dict] | None) -> str:
    """La imagen más grande de una lista de Spotify.

    Las portadas subidas traen una sola imagen; los mosaicos de 4 discos traen
    640, 300 y 60 px, y la última (la que se usaba antes) se veía borrosa.
    Si solo hay un mosaico pequeño, se pide su versión de 640 px.
    """
    valid = [image for image in (images or []) if image.get("url")]
    if not valid:
        return ""
    largest = max(valid, key=lambda image: image.get("width") or 640)
    url = str(largest["url"])
    if (largest.get("width") or 640) < 640:
        url = _MOSAIC_SIZE.sub(r"\g<1>640\g<3>", url)
    return url

class _CallbackRequestHandler(BaseHTTPRequestHandler):
    """Receives the Spotify redirect and forwards it to the auth manager."""

    def do_GET(self):
        query = parse_qs(urlparse(self.path).query)
        code = (query.get("code") or [None])[0]
        state = (query.get("state") or [None])[0]
        error = (query.get("error") or [None])[0]
        if code is None and error is None:
            body = _callback_page("Spotify", "Esperando la autorización de Spotify…")
        else:
            body = _callback_page(*self.server.on_spotify_callback(code=code, state=state, error=error))
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, format, *args):
        return


class _CallbackServer(ThreadingHTTPServer):
    """HTTP server on the loopback redirect port, alive for the app's lifetime.

    Unlike spotipy's ephemeral server this keeps listening after (and before)
    each auth flow, so late or duplicated callbacks get a friendly page
    instead of ERR_CONNECTION_REFUSED.
    """

    daemon_threads = True
    allow_reuse_address = True

    def __init__(self, port: int, on_spotify_callback) -> None:
        self.on_spotify_callback = on_spotify_callback
        super().__init__(("127.0.0.1", port), _CallbackRequestHandler)


# Variantes que siguen siendo la misma grabación. "Live", "Extended Mix" o "Radio Edit"
# son versiones distintas y no se igualan.
_SAME_RECORDING = r"remaster(?:ed)?(?: \d{4})?|\d{4} remaster(?:ed)?|original mix|explicit|clean"


def normalize_text(text: str) -> str:
    """Minúsculas, sin acentos ni signos: para comparar nombres de distinta procedencia."""
    text = unicodedata.normalize("NFKD", str(text or "")).encode("ascii", "ignore").decode("ascii").lower()
    text = text.replace("&", " and ")
    return " ".join(re.sub(r"[^a-z0-9]+", " ", text).split())


def normalize_title(title: str) -> str:
    """Título comparable: sin "(feat. X)", "- Remastered 2011", "(Original Mix)" y similares."""
    title = str(title or "")
    title = re.sub(r"[\(\[][^\)\]]*\b(?:feat|ft|with)\b[^\)\]]*[\)\]]", " ", title, flags=re.IGNORECASE)
    title = re.sub(r"\b(?:feat|ft)\.?\s.*$", " ", title, flags=re.IGNORECASE)
    title = normalize_text(title)
    title = re.sub(rf"\b(?:{_SAME_RECORDING})\b", " ", title)
    return " ".join(title.split())


class SpotifyAuthManager:
    """Manages the Spotify OAuth flow and cached token state."""

    def __init__(self, state: RuntimeState) -> None:
        self.state = state
        self.auth_state: dict[str, object] = {"status": "not_configured", "error": None}
        self._pending: LocalSpotifyOAuth | None = None
        self._pending_since: float = 0.0
        self._callback_server: _CallbackServer | None = None
        self._lock = threading.Lock()
        # Cliente con credenciales de la app (sin usuario), reutilizado entre llamadas:
        # así el token se pide una vez por hora y no en cada búsqueda.
        self._app_client_key: tuple[str, str] | None = None
        self._app_client_cache: spotipy.Spotify | None = None
        self._track_cache: dict[str, dict] = {}
        self._genre_cache: dict[str, str] = {}
        self._label_cache: dict[str, str] = {}
        self._client_lock = threading.Lock()

    def _app_client(self) -> spotipy.Spotify:
        config = self.state.config_store.get()
        client_id = config.get("spotify_client_id", "")
        client_secret = self.state.config_store.get_secret("spotify_client_secret")
        if not client_id or not client_secret:
            raise RuntimeError("Configura Spotify Client ID y Client Secret en Configuración.")
        key = (client_id, client_secret)
        with self._client_lock:
            if self._app_client_cache is None or self._app_client_key != key:
                auth = SpotifyClientCredentials(
                    client_id=client_id,
                    client_secret=client_secret,
                    # En memoria: por defecto spotipy escribe un archivo .cache en la carpeta actual.
                    cache_handler=MemoryCacheHandler(),
                )
                self._app_client_cache = spotipy.Spotify(auth_manager=auth, requests_timeout=15)
                self._app_client_key = key
            return self._app_client_cache

    def _oauth(self) -> LocalSpotifyOAuth:
        config = self.state.config_store.get()
        client_id = config.get("spotify_client_id", "")
        client_secret = self.state.config_store.get_secret("spotify_client_secret")
        if not client_id or not client_secret:
            raise RuntimeError("Configura primero Spotify Client ID y Client Secret en Settings.")
        return LocalSpotifyOAuth(
            client_id=client_id,
            client_secret=client_secret,
            redirect_uri=config.get("spotify_redirect_uri", "http://127.0.0.1:8080/callback"),
            scope="playlist-read-private playlist-read-collaborative",
            # Cache fijado a data_dir: el default (.cache relativo al CWD)
            # cambia según desde dónde se lance la app y el token "desaparece".
            cache_path=str(data_dir() / "spotify_token.json"),
            open_browser=True,
        )

    def _cached_token_valid(self, auth: LocalSpotifyOAuth) -> bool:
        """Return True when a usable token already exists (refreshing if needed)."""
        token = auth.validate_token(auth.cache_handler.get_cached_token())
        if token is None:
            return False
        if auth.is_token_expired(token):
            token = auth.refresh_access_token(token["refresh_token"])
            auth.cache_handler.save_token_to_cache(token)
        return True

    def _ensure_callback_server(self, redirect_uri: str) -> None:
        port = urlparse(redirect_uri).port
        if not port:
            raise RuntimeError(
                "El redirect URI de Spotify debe incluir un puerto "
                "(p. ej. http://127.0.0.1:8080/callback)."
            )
        if self._callback_server is not None:
            if self._callback_server.server_port == port:
                return
            self._callback_server.shutdown()
            self._callback_server.server_close()
            self._callback_server = None
        self._callback_server = _CallbackServer(port, self._handle_callback)
        threading.Thread(target=self._callback_server.serve_forever, daemon=True).start()

    def _handle_callback(self, code: str | None, state: str | None, error: str | None) -> tuple[str, str]:
        """Called by the callback server when Spotify redirects back."""
        with self._lock:
            auth = self._pending
            if error:
                self._pending = None
                self.auth_state = {"status": "error", "error": error}
                self.state.logs.add(f"[spotify] Error de autorización: {error}")
                return (
                    "Autorización rechazada",
                    f"Spotify devolvió un error: {error}. Volvé a la app e intentá de nuevo.",
                )
            if auth is None or code is None:
                return (
                    "Autorización no disponible",
                    "Esta solicitud ya no está activa. Volvé a la app y presioná "
                    "«conectar Spotify» para generar un link nuevo.",
                )
            if auth.state is not None and state != auth.state:
                return (
                    "Autorización inválida",
                    "Esta respuesta de Spotify no coincide con la solicitud actual. "
                    "Si estás autorizando, completá el proceso en la pestaña que se abrió "
                    "o generá un link nuevo desde la app.",
                )
            try:
                auth.get_access_token(code=code, as_dict=False, check_cache=False)
            except Exception as exc:
                self._pending = None
                self.auth_state = {"status": "error", "error": str(exc)}
                self.state.logs.add(f"[spotify] Error de autorización: {exc}")
                return (
                    "Error de autorización",
                    f"{exc}. Volvé a la app e intentá de nuevo.",
                )
            self._pending = None
            self.auth_state = {"status": "authenticated", "error": None}
            self.state.logs.add("[spotify] Autorización completada desde Settings")
            return (
                "Autorización completada",
                "Spotify quedó conectado. Ya podés volver a la app.",
            )

    def status(self) -> dict[str, object]:
        config = self.state.config_store.get()
        if not config.get("spotify_client_id") or not self.state.config_store.get_secret("spotify_client_secret"):
            return {"status": "not_configured"}
        if self.auth_state.get("status") == "authenticating":
            if self._pending is None or time.monotonic() - self._pending_since > PENDING_AUTH_TIMEOUT_S:
                self._pending = None
                self.auth_state = {"status": "not_authenticated", "error": None}
            return dict(self.auth_state)
        try:
            auth = self._oauth()
            token = auth.cache_handler.get_cached_token()
            authenticated = bool(token and auth.validate_token(token))
            status = "authenticated" if authenticated else "not_authenticated"
            self.auth_state = {"status": status, "error": None}
            return dict(self.auth_state)
        except Exception as exc:
            return {"status": "error", "error": str(exc)}

    def start(self, force: bool = False) -> tuple[dict[str, object], int]:
        with self._lock:
            if self._pending is not None:
                return dict(self.auth_state), 202
            try:
                auth = self._oauth()
            except Exception as exc:
                return {"status": "not_configured", "error": str(exc)}, 400
            if not force:
                try:
                    if self._cached_token_valid(auth):
                        self.auth_state = {"status": "authenticated", "error": None}
                        return dict(self.auth_state), 200
                except Exception:
                    pass
            try:
                # El servidor queda escuchando antes de exponer el link o abrir
                # el navegador: Spotify redirige al instante cuando el usuario
                # ya autorizó la app.
                self._ensure_callback_server(auth.redirect_uri)
            except Exception as exc:
                self.auth_state = {"status": "error", "error": f"No se pudo abrir el puerto de callback: {exc}"}
                self.state.logs.add(f"[spotify] {self.auth_state['error']}")
                return dict(self.auth_state), 500
            auth.state = secrets.token_urlsafe(16)
            # Reautorizar muestra la pantalla de Spotify aunque ya haya sesión,
            # para poder cambiar de cuenta en lugar de re-usar el token.
            auth.show_dialog = force
            self._pending = auth
            self._pending_since = time.monotonic()
            auth_url = auth.get_authorize_url()
            self.auth_state = {"status": "authenticating", "url": auth_url, "error": None}
            auth._open_auth_url()
            return dict(self.auth_state), 202

    def search_tracks(self, query: str, limit: int = 10) -> list[dict[str, str]]:
        spotify = self._app_client()
        items = spotify.search(q=query, type="track", limit=limit).get("tracks", {}).get("items", [])
        tracks: list[dict[str, str]] = []
        for track in items:
            album = track.get("album") or {}
            artists = " ".join(artist.get("name", "") for artist in track.get("artists", []))
            images = album.get("images") or []
            tracks.append({
                "track_name": str(track.get("name") or ""),
                "artists": artists,
                "album": str(album.get("name") or ""),
                "duration_ms": str(track.get("duration_ms") or ""),
                "spotify_url": str((track.get("external_urls") or {}).get("spotify") or ""),
                "spotify_preview": str(track.get("preview_url") or ""),
                "search_query": f"{artists} {track.get('name', '')}".strip(),
                "cover_url": str(images[0].get("url") if images else ""),
            })
        return tracks

    def search_track_metadata(self, query: str) -> dict[str, str]:
        spotify = self._app_client()
        results = spotify.search(q=query, type="track", limit=1).get("tracks", {}).get("items", [])
        if not results:
            raise RuntimeError("No se encontró el track en Spotify.")
        track = results[0]
        images = (track.get("album") or {}).get("images") or []
        return {
            "track_key": str(track.get("id") or ""),
            "track_name": str(track.get("name") or ""),
            "artists": " ".join(artist.get("name", "") for artist in track.get("artists", [])),
            "album": str((track.get("album") or {}).get("name") or ""),
            "cover_url": str(images[0].get("url") if images else ""),
        }

    def get_track_metadata(self, track_key: str) -> dict[str, str]:
        if not track_key or len(track_key) != 22 or ":" in track_key:
            raise RuntimeError("track_key no es un ID de Spotify")
        spotify = self._app_client()
        track = spotify.track(track_key)
        album = track.get("album") or {}
        images = album.get("images") or []
        artists = " ".join(artist.get("name", "") for artist in track.get("artists", []))
        return {
            "track_key": str(track.get("id") or ""),
            "track_name": str(track.get("name") or ""),
            "artists": artists,
            "album": str(album.get("name") or ""),
            "cover_url": str(images[0].get("url") if images else ""),
        }

    def _artist_genre(self, spotify: spotipy.Spotify, artist_id: str) -> str:
        """Primer género del artista (Spotify no da géneros por canción). Vacío si no hay."""
        if not artist_id:
            return ""
        if artist_id not in self._genre_cache:
            try:
                genres = spotify.artist(artist_id).get("genres") or []
            except Exception:
                genres = []
            self._genre_cache[artist_id] = str(genres[0]).title() if genres else ""
        return self._genre_cache[artist_id]

    def _album_label(self, spotify: spotipy.Spotify, album_id: str) -> str:
        """Sello del álbum (solo viene en el álbum completo, no en el de la canción)."""
        if not album_id:
            return ""
        if album_id not in self._label_cache:
            try:
                label = spotify.album(album_id).get("label") or ""
            except Exception:
                label = ""
            self._label_cache[album_id] = str(label).strip()
        return self._label_cache[album_id]

    def get_full_track_metadata(self, track_key: str) -> dict[str, object]:
        """Todos los datos de una canción de Spotify listos para escribir como tags.

        Devuelve los campos de audio_tags.TAG_FIELDS más track_key, track_name,
        artists (formato de la app, unidos por espacio) y cover_url.
        """
        if not track_key or len(track_key) != 22 or ":" in track_key:
            raise RuntimeError("track_key no es un ID de Spotify")
        cached = self._track_cache.get(track_key)
        if cached is not None:
            return dict(cached)
        spotify = self._app_client()
        track = spotify.track(track_key)
        album = track.get("album") or {}
        artists = [a for a in track.get("artists") or [] if a.get("name")]
        album_artists = [a.get("name", "") for a in album.get("artists") or [] if a.get("name")]
        images = album.get("images") or []
        metadata = {
            "track_key": str(track.get("id") or track_key),
            "track_name": str(track.get("name") or ""),
            "artists": " ".join(a["name"] for a in artists),
            "cover_url": str(images[0].get("url") if images else ""),
            "title": str(track.get("name") or ""),
            "artist": ", ".join(a["name"] for a in artists),
            "album": str(album.get("name") or ""),
            "album_artist": ", ".join(album_artists),
            "track_number": track.get("track_number") or 0,
            "track_total": album.get("total_tracks") or 0,
            "disc_number": track.get("disc_number") or 0,
            "date": str(album.get("release_date") or ""),
            "isrc": str((track.get("external_ids") or {}).get("isrc") or ""),
            "genre": self._artist_genre(spotify, str(artists[0].get("id") or "")) if artists else "",
            "label": self._album_label(spotify, str(album.get("id") or "")),
            "remixer": remixer_from_title(str(track.get("name") or "")),
        }
        if len(self._track_cache) > 2000:
            self._track_cache.clear()
        self._track_cache[track_key] = metadata
        return dict(metadata)

    def find_track_id(self, title: str, artist: str) -> str:
        """ID de Spotify solo si la coincidencia es clara (mismo título y artista); si no, ""."""
        title_n = normalize_title(title)
        artist_n = normalize_text(artist)
        if not title_n or not artist_n:
            return ""
        spotify = self._app_client()
        items = spotify.search(q=f"{artist} {title}", type="track", limit=5).get("tracks", {}).get("items", [])
        for track in items:
            if normalize_title(track.get("name", "")) != title_n:
                continue
            names = [normalize_text(a.get("name", "")) for a in track.get("artists") or []]
            if any(name and (name in artist_n or artist_n in name) for name in names):
                return str(track.get("id") or "")
        return ""

    def match_track(self, artist: str, title: str, artist_is_guess: bool = False) -> dict[str, object] | None:
        """Busca «artista - título» (nombre de un archivo) y devuelve solo una coincidencia fiable.

        Comprueba título y artista de cada resultado en vez de fiarse del primero de Spotify.
        Si el archivo es una versión («(X Edit)», «- Y Remix») que Spotify no tiene, vale la
        original con ``exact: False``. ``artist_is_guess``: el artista sale de una carpeta y
        puede ser basura; entonces se admite también una coincidencia solo por título.
        """
        version = " ".join(re.findall(r"[\(\[]([^\)\]]*)[\)\]]", title))
        dash = re.split(r"\s+-\s+", title, maxsplit=1)
        if len(dash) == 2:
            version = f"{version} {dash[1]}"
        core = re.sub(r"[\(\[][^\)\]]*[\)\]]", " ", dash[0])
        core = " ".join(core.split())
        core_n = normalize_title(core)
        artist_n = normalize_text(artist)
        version_n = normalize_title(version)
        if not core_n:
            return None

        def core_of(name: str) -> str:
            name = re.split(r"\s+-\s+", str(name or ""), maxsplit=1)[0]
            return normalize_title(re.sub(r"[\(\[][^\)\]]*[\)\]]", " ", name))

        def artist_ok(track: dict) -> bool:
            names = [normalize_text(a.get("name", "")) for a in track.get("artists") or []]
            return any(name and (name in artist_n or artist_n in name) for name in names)

        queries: list[tuple[str, bool]] = []  # (búsqueda, exige artista)
        if artist_n:
            if version_n:
                queries.append((f"{artist} {core} {version}", True))
            queries.append((f'track:"{core}" artist:"{artist}"', True))
            queries.append((f"{artist} {core}", True))
        if not artist_n or artist_is_guess:
            queries.append((core, False))

        spotify = self._app_client()
        seen: set[tuple[str, bool]] = set()
        best: tuple[int, dict] | None = None
        for query, need_artist in queries:
            items = spotify.search(q=query[:250], type="track", limit=10).get("tracks", {}).get("items", [])
            for track in items:
                track_id = str(track.get("id") or "")
                if not track_id or (track_id, need_artist) in seen:
                    continue
                seen.add((track_id, need_artist))
                if core_of(track.get("name", "")) != core_n:
                    continue
                has_artist = artist_ok(track) if artist_n else False
                if need_artist and not has_artist:
                    continue
                full_n = normalize_text(track.get("name", ""))
                same_version = (
                    all(word in full_n.split() for word in version_n.split()) if version_n
                    else normalize_title(track.get("name", "")) == core_n
                )
                score = (4 if has_artist else 0) + (2 if same_version else 0) + int(track.get("popularity") or 0) / 100
                if best is None or score > best[0]:
                    best = (score, {**track, "_exact": same_version, "_artist": has_artist})
            if best and best[1]["_artist"] and best[1]["_exact"]:
                break
        if best is None:
            return None
        track = best[1]
        images = (track.get("album") or {}).get("images") or []
        return {
            "track_key": str(track.get("id") or ""),
            "track_name": str(track.get("name") or ""),
            "artists": ", ".join(a.get("name", "") for a in track.get("artists", [])),
            "album": str((track.get("album") or {}).get("name") or ""),
            "cover_url": str(images[0].get("url") if images else ""),
            "exact": bool(track["_exact"]),
            "artist_verified": bool(track["_artist"]),
        }

    def search_cover(self, track_name: str, artists: str) -> str:
        spotify = self._app_client()
        query = f"track:{track_name} artist:{artists}".strip()
        results = spotify.search(q=query, type="track", limit=1).get("tracks", {}).get("items", [])
        if not results:
            raise RuntimeError("No se encontró una portada coincidente en Spotify.")
        images = (results[0].get("album") or {}).get("images") or []
        if not images or not images[0].get("url"):
            raise RuntimeError("El track encontrado no tiene portada en Spotify.")
        return images[0]["url"]

    def search_cover_candidates(self, query: str, limit: int = 8) -> list[dict[str, str]]:
        """Devuelve varias portadas candidatas (una por álbum) para elegir a mano."""
        spotify = self._app_client()
        items = spotify.search(q=query, type="track", limit=limit).get("tracks", {}).get("items", [])
        candidates: list[dict[str, str]] = []
        seen: set[str] = set()
        for track in items:
            album = track.get("album") or {}
            images = [image for image in (album.get("images") or []) if image.get("url")]
            if not images:
                continue
            full = images[0]["url"]
            if full in seen:
                continue
            seen.add(full)
            # Miniatura: la imagen más cercana a 300 px, para que la rejilla cargue rápido.
            thumb = min(images, key=lambda image: abs((image.get("width") or 640) - 300))["url"]
            candidates.append({
                "track_name": str(track.get("name") or ""),
                "artists": ", ".join(artist.get("name", "") for artist in track.get("artists", [])),
                "album": str(album.get("name") or ""),
                "year": str(album.get("release_date") or "")[:4],
                "cover_url": full,
                "thumb_url": thumb,
            })
        return candidates

    def link_name(self, url: str) -> str:
        """Nombre visible de un link de Spotify (playlist, álbum, artista o track)."""
        link_type, link_id = parse_spotify_id(url)
        fetchers = {
            "playlist": lambda sp: sp.playlist(link_id),
            "album": lambda sp: sp.album(link_id),
            "artist": lambda sp: sp.artist(link_id),
            "track": lambda sp: sp.track(link_id),
        }
        fetch = fetchers.get(link_type)
        if fetch is None:
            return ""
        try:
            return str(fetch(self._app_client()).get("name") or "")
        except Exception:
            pass
        # Playlists privadas no las ve el cliente de credenciales de app:
        # hace falta el token OAuth del usuario (si conectó Spotify).
        auth = self._oauth()
        if not auth.cache_handler.get_cached_token():
            raise RuntimeError("No se pudo obtener el nombre del link de Spotify.")
        return str(fetch(spotipy.Spotify(auth_manager=auth)).get("name") or "")

    def playlists(self) -> tuple[list[dict], str | None]:
        """Return (playlists, error_message)."""
        try:
            auth = self._oauth()
            token = auth.cache_handler.get_cached_token()
            if not token:
                return [], "Conecta Spotify desde Settings primero."
            spotify = spotipy.Spotify(auth_manager=auth)
            current_user = spotify.current_user()
            owner_id = current_user.get("id")
            playlists: list[dict] = []
            response = spotify.current_user_playlists(limit=50)
            while response and len(playlists) < 500:
                for playlist in response.get("items", []):
                    if not playlist or not playlist.get("id"):
                        continue
                    owner = playlist.get("owner") or {}
                    is_mine = bool(owner_id) and owner.get("id") == owner_id
                    collaborative = bool(playlist.get("collaborative"))
                    # Tuyas: creadas por ti. Colaborativas: cualquiera con edición
                    # compartida. Seguidas: de otra persona y que solo sigues.
                    kind = "collaborative" if collaborative else ("mine" if is_mine else "followed")
                    images = [image for image in (playlist.get("images") or []) if image.get("url")]
                    tracks_info = playlist.get("tracks") or playlist.get("items") or {}
                    playlists.append({
                        "id": playlist["id"],
                        "name": playlist.get("name") or "Sin nombre",
                        "url": playlist.get("external_urls", {}).get(
                            "spotify",
                            f"https://open.spotify.com/playlist/{playlist['id']}",
                        ),
                        "kind": kind,
                        "owner": owner.get("display_name") or owner.get("id") or "",
                        "image": best_image_url(images),
                        "track_count": tracks_info.get("total") if isinstance(tracks_info, dict) else None,
                        # Spotify devuelve la biblioteca de la más reciente a la más
                        # antigua (creada o añadida): guardamos ese orden.
                        "position": len(playlists),
                    })
                if not response.get("next"):
                    break
                response = spotify.next(response)
            playlists.sort(key=lambda playlist: playlist["name"].casefold())
            return playlists, None
        except Exception as exc:
            self.state.logs.add(f"[spotify] Error al cargar playlists: {exc}")
            return [], str(exc)
