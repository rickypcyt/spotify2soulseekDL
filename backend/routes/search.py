"""Soulseek search endpoints (slskd-backed)."""

from __future__ import annotations

import uuid
from datetime import datetime, timezone
from concurrent.futures import ThreadPoolExecutor
from typing import TYPE_CHECKING

from flask import Blueprint, jsonify, request

from backend.database import get_metadata_value, set_metadata_value
from backend.slskd_client import MAX_SEARCH_QUERY_LENGTH

if TYPE_CHECKING:
    from backend.runtime import RuntimeState

# Última lista conocida de cada carpeta remota abierta, para poder verla aunque
# el usuario se desconecte. Clave "usuario\nruta"; se guardan las más recientes.
FOLDER_CACHE_KEY = "soulseek_folder_cache"
FOLDER_CACHE_LIMIT = 300


def _store_folder_cache(cache_key: str, body: dict) -> None:
    files = body.get("files") or []
    if not files:
        return
    cache = get_metadata_value(FOLDER_CACHE_KEY, {})
    if not isinstance(cache, dict):
        cache = {}
    cache.pop(cache_key, None)
    cache[cache_key] = {
        "files": files,
        "locked": bool(body.get("locked")),
        "cachedAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
    }
    # dict conserva el orden de inserción: las primeras son las más antiguas.
    while len(cache) > FOLDER_CACHE_LIMIT:
        cache.pop(next(iter(cache)))
    set_metadata_value(FOLDER_CACHE_KEY, cache)


def create_blueprint(state: RuntimeState) -> Blueprint:
    bp = Blueprint("search", __name__)

    @bp.route("/api/search_soulseek", methods=["POST"])
    @bp.route("/api/search_slskr", methods=["POST"])
    def api_search_soulseek():
        data = request.get_json() or {}
        query = str(data.get("query", "")).strip()
        if not query:
            state.logs.add("[search] Error: falta query")
            return jsonify({"error": "Falta query"}), 400
        if len(query) > MAX_SEARCH_QUERY_LENGTH:
            return jsonify({"error": f"La búsqueda no puede superar {MAX_SEARCH_QUERY_LENGTH} caracteres"}), 400
        body, status = state.slskd.create_search(query)
        return jsonify(body), status

    @bp.route("/api/soulseek/users/status", methods=["POST"])
    def api_soulseek_user_statuses():
        data = request.get_json() or {}
        usernames = data.get("usernames", [])
        if not isinstance(usernames, list):
            return jsonify({"error": "usernames debe ser una lista"}), 400
        unique_usernames = list(dict.fromkeys(
            str(username).strip() for username in usernames if str(username).strip()
        ))[:30]
        # En paralelo: en serie, 30 usuarios a 5 s de timeout bloqueaban la petición.
        with ThreadPoolExecutor(max_workers=8) as pool:
            statuses = dict(zip(unique_usernames, pool.map(state.slskd.user_status, unique_usernames)))
        return jsonify({"statuses": statuses})

    @bp.route("/api/soulseek/users/directory", methods=["POST"])
    def api_soulseek_user_directory():
        """«Ir a carpeta»: lista la carpeta remota de un resultado de búsqueda."""
        data = request.get_json() or {}
        username = str(data.get("username", "")).strip()
        directory = str(data.get("directory", "")).strip()
        if not username or not directory:
            return jsonify({"error": "Faltan username y directory"}), 400
        if len(directory) > 1024:
            return jsonify({"error": "Ruta demasiado larga"}), 400
        cache_key = f"{username}\n{directory}"
        if not state.slskd.ensure_available():
            body, status = {"error": state.slskd.unavailable_message()}, 503
        else:
            body, status = state.slskd.browse_directory(username, directory)
        if status == 200:
            _store_folder_cache(cache_key, body)
            return jsonify(body), status
        # El usuario está offline (o slskd no responde): mostramos la última lista conocida.
        cache = get_metadata_value(FOLDER_CACHE_KEY, {})
        cached = cache.get(cache_key) if isinstance(cache, dict) else None
        if cached:
            return jsonify({
                "username": username,
                "directory": directory,
                "files": cached.get("files", []),
                "locked": bool(cached.get("locked")),
                "cached": True,
                "cachedAt": cached.get("cachedAt", ""),
                "offlineError": str(body.get("error") or ""),
            }), 200
        return jsonify(body), status

    @bp.route("/api/search_soulseek/<search_id>", methods=["GET", "DELETE"])
    @bp.route("/api/search_slskr/<search_id>", methods=["GET", "DELETE"])
    def api_get_search_soulseek(search_id):
        try:
            uuid.UUID(search_id)
        except (ValueError, AttributeError):
            return jsonify({"error": "searchId inválido"}), 400
        if request.method == "DELETE":
            body, status = state.slskd.cancel_search(search_id)
            return jsonify(body), status
        light = request.args.get("light") in {"1", "true"}
        body, status = state.slskd.get_search(search_id, light=light)
        return jsonify(body), status

    return bp
