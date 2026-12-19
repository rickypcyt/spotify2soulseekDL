"""Spotify auth, playlists and per-track playlist status endpoints."""

from __future__ import annotations

from typing import TYPE_CHECKING

from flask import Blueprint, jsonify, request

from backend.database import get_playlist_track_statuses, set_playlist_track_status

if TYPE_CHECKING:
    from backend.runtime import RuntimeState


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

        Acepta varios ``q`` (de más a menos preciso) y devuelve el primero que encuentre.
        """
        queries = [q.strip() for q in request.args.getlist("q") if q.strip()][:3]
        if not queries:
            return jsonify({"error": "Falta q"}), 400
        last_error = "No se encontró la canción en Spotify."
        for query in queries:
            try:
                return jsonify(state.spotify_auth.search_track_metadata(query[:200]))
            except RuntimeError as exc:
                last_error = str(exc)
                if "Configura Spotify" in last_error:
                    break
            except Exception as exc:
                state.logs.add(f"[spotify] Error al buscar «{query}»: {exc}")
                last_error = "Spotify no respondió."
                break
        return jsonify({"error": last_error}), 404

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
