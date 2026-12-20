"""Spotify auth, playlists and per-track playlist status endpoints."""

from __future__ import annotations

import threading
from concurrent.futures import ThreadPoolExecutor
from typing import TYPE_CHECKING

from flask import Blueprint, jsonify, request

from backend.database import (
    get_metadata_value,
    get_playlist_track_statuses,
    set_metadata_value,
    set_playlist_track_status,
)

if TYPE_CHECKING:
    from backend.runtime import RuntimeState

# Coincidencias de Spotify por «artista/título» de archivo (también las fallidas, como
# None), para que las cards de una carpeta no vuelvan a preguntar ni sin conexión.
MATCH_CACHE_KEY = "spotify_track_match_cache"
MATCH_CACHE_LIMIT = 5000
MAX_MATCH_BATCH = 40
_match_cache_lock = threading.Lock()


def _match_key(item: dict) -> str:
    return f"{item['artist'].lower()}\x1f{item['title'].lower()}\x1f{int(item['artist_guess'])}"


def create_blueprint(state: RuntimeState) -> Blueprint:
    bp = Blueprint("spotify", __name__)

    @bp.route("/api/spotify/auth/status")
    def api_spotify_auth_status():
        return jsonify(state.spotify_auth.status())

    @bp.route("/api/spotify/auth/start", methods=["POST"])
    def api_spotify_auth_start():
        data = request.get_json(silent=True) or {}
        body, status = state.spotify_auth.start(force=bool(data.get("force")))
        return jsonify(body), status

    @bp.route("/api/spotify/playlists")
    def api_spotify_playlists():
        playlists, error = state.spotify_auth.playlists()
        if error is not None:
            return jsonify({"error": error}), 500
        return jsonify({"playlists": playlists})

    @bp.route("/api/spotify/link-name")
    def api_spotify_link_name():
        url = request.args.get("url", "").strip()
        if not url:
            return jsonify({"error": "Falta url"}), 400
        try:
            return jsonify({"name": state.spotify_auth.link_name(url)})
        except Exception as exc:
            state.logs.add(f"[spotify] Error al resolver nombre del link: {exc}")
            return jsonify({"name": "", "error": str(exc)})

    @bp.route("/api/spotify/find-track")
    def api_spotify_find_track():
        """Busca un archivo de Soulseek en Spotify para escuchar su embed.

        ``artist`` y ``title`` salen del nombre del archivo; ``artist_guess=1`` si el artista
        se dedujo de una carpeta. Solo devuelve coincidencias comprobadas, nunca «lo primero».
        """
        artist = request.args.get("artist", "").strip()[:200]
        title = request.args.get("title", "").strip()[:200]
        if not title:
            return jsonify({"error": "Falta title"}), 400
        try:
            match = state.spotify_auth.match_track(artist, title, request.args.get("artist_guess") == "1")
        except RuntimeError as exc:
            return jsonify({"error": str(exc)}), 400
        except Exception as exc:
            state.logs.add(f"[spotify] Error al buscar «{artist} - {title}»: {exc}")
            return jsonify({"error": "Spotify no respondió."}), 502
        if not match:
            who = f"«{artist} - {title}»" if artist else f"«{title}»"
            return jsonify({"error": f"{who} no está en Spotify."}), 404
        return jsonify(match)

    @bp.route("/api/spotify/match-tracks", methods=["POST"])
    def api_spotify_match_tracks():
        """Varios archivos a la vez → título, artistas, álbum y portada (para las cards).

        Entrada: ``{"tracks": [{"id", "artist", "title", "artist_guess"}]}``. Salida:
        ``{"matches": {id: {...} | null}}``; null = no está en Spotify.
        """
        data = request.get_json() or {}
        raw = data.get("tracks") if isinstance(data.get("tracks"), list) else []
        items = []
        for entry in raw[:MAX_MATCH_BATCH]:
            if not isinstance(entry, dict):
                continue
            title = str(entry.get("title", "")).strip()[:200]
            if not title:
                continue
            items.append({
                "id": str(entry.get("id", "")),
                "artist": str(entry.get("artist", "")).strip()[:200],
                "title": title,
                "artist_guess": bool(entry.get("artist_guess")),
            })

        cache = get_metadata_value(MATCH_CACHE_KEY, {})
        if not isinstance(cache, dict):
            cache = {}
        matches: dict[str, object] = {}
        pending: dict[str, dict] = {}
        for item in items:
            key = _match_key(item)
            if key in cache:
                matches[item["id"]] = cache[key]
            else:
                pending.setdefault(key, item)

        error = ""
        if pending:
            def lookup(item: dict):
                try:
                    return state.spotify_auth.match_track(item["artist"], item["title"], item["artist_guess"])
                except RuntimeError:
                    raise
                except Exception as exc:  # fallo de red/cuota: no se guarda, se reintenta otro día
                    state.logs.add(f"[spotify] match-tracks «{item['artist']} - {item['title']}»: {exc}")
                    return ...

            try:
                # Pocos hilos: Spotify limita las peticiones por ventana de tiempo.
                with ThreadPoolExecutor(max_workers=3) as pool:
                    found = dict(zip(pending, pool.map(lookup, pending.values())))
            except RuntimeError as exc:  # Spotify sin configurar
                found = {}
                error = str(exc)
            fresh = {key: value for key, value in found.items() if value is not ...}
            with _match_cache_lock:
                stored = get_metadata_value(MATCH_CACHE_KEY, {})
                stored = stored if isinstance(stored, dict) else {}
                stored.update(fresh)
                while len(stored) > MATCH_CACHE_LIMIT:
                    stored.pop(next(iter(stored)))
                set_metadata_value(MATCH_CACHE_KEY, stored)
            for item in items:
                key = _match_key(item)
                if key in fresh:
                    matches[item["id"]] = fresh[key]
        return jsonify({"matches": matches, "error": error})

    @bp.route("/api/playlist/status", methods=["GET", "POST"])
    def api_playlist_status():
        if request.method == "GET":
            playlist_key = request.args.get("playlist_key", "").strip()
            if not playlist_key:
                return jsonify({"error": "Falta playlist_key"}), 400
            return jsonify({"statuses": get_playlist_track_statuses(playlist_key)})

        data = request.get_json() or {}
        playlist_key = str(data.get("playlist_key", "")).strip()
        track_key = str(data.get("track_key", "")).strip()
        downloaded = data.get("downloaded")
        ignored = data.get("ignored")
        if not playlist_key or not track_key:
            return jsonify({"error": "playlist_key y track_key son obligatorios"}), 400
        if downloaded is None and ignored is None:
            return jsonify({"error": "Se requiere downloaded o ignored"}), 400
        try:
            saved = set_playlist_track_status(
                playlist_key,
                track_key,
                None if downloaded is None else bool(downloaded),
                None if ignored is None else bool(ignored),
            )
            return jsonify({"ok": True, "playlist_key": playlist_key, "track_key": track_key, **saved})
        except Exception as exc:
            state.logs.add(f"[playlist] Error al guardar estado: {exc}")
            return jsonify({"error": str(exc)}), 500

    return bp
