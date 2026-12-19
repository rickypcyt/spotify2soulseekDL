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
