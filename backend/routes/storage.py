"""Storage endpoints backed by SQLite (replaces localStorage)."""

from __future__ import annotations

from typing import TYPE_CHECKING

from flask import Blueprint, Response, jsonify, request

from backend.database import (
    clear_url_history,
    delete_playlist_snapshot,
    get_metadata_value,
    get_output_folder_pref,
    load_playlist_snapshot,
    load_search_cache,
    load_search_prefs,
    load_url_history,
    load_waveform,
    save_playlist_snapshot,
    save_search_cache,
    save_search_prefs,
    save_url_history,
    save_waveform,
    set_metadata_value,
    set_output_folder_pref,
)

if TYPE_CHECKING:
    from backend.runtime import RuntimeState


def create_blueprint(state: RuntimeState) -> Blueprint:
    bp = Blueprint("storage", __name__)

    # ---- ondas del reproductor (binario opaco que arma el frontend) ----
    @bp.route("/api/storage/waveform", methods=["GET", "PUT"])
    def api_waveform():
        key = request.args.get("key", "").strip()
        try:
            version = int(request.args.get("v", "0"))
        except ValueError:
            version = 0
        if not key or len(key) > 4096 or version <= 0:
            return jsonify({"error": "key y v son obligatorios"}), 400
        if request.method == "GET":
            data = load_waveform(key, version)
            if data is None:
                return jsonify({"error": "sin onda"}), 404
            return Response(data, mimetype="application/octet-stream")
        data = request.get_data(cache=False)
        if not data or len(data) > 4 * 1024 * 1024:
            return jsonify({"error": "onda vacía o demasiado grande"}), 400
        save_waveform(key, version, data)
        return jsonify({"ok": True})

    # ---- playlist tabs (pestañas abiertas) ----
    @bp.route("/api/storage/playlist-tabs", methods=["GET", "PUT"])
    def api_playlist_tabs():
        if request.method == "GET":
            data = get_metadata_value("playlist_tabs", None)
            if not isinstance(data, dict):
                data = {"tabs": [], "active": None}
            return jsonify(data)
        data = request.get_json() or {}
        tabs = data.get("tabs", [])
        if not isinstance(tabs, list):
            tabs = []
        actives = data.get("actives")
        if not isinstance(actives, dict):
            actives = {}
        set_metadata_value(
            "playlist_tabs",
            {"tabs": tabs[:30], "active": data.get("active"), "actives": actives},
        )
        return jsonify({"ok": True})

    # ---- per-playlist snapshots (tracks de cada pestaña) ----
    @bp.route("/api/storage/playlist-snapshot", methods=["GET", "PUT", "DELETE"])
    def api_playlist_snapshot():
        if request.method == "GET":
            playlist_key = request.args.get("playlist_key", "")
            return jsonify(load_playlist_snapshot(playlist_key))
        if request.method == "DELETE":
            playlist_key = request.args.get("playlist_key", "")
            delete_playlist_snapshot(playlist_key)
            return jsonify({"ok": True})
        data = request.get_json() or {}
        playlist_key = str(data.get("playlist_key", "")).strip()
        if not playlist_key:
            return jsonify({"error": "Falta playlist_key"}), 400
        save_playlist_snapshot(playlist_key, data.get("snapshot") or {})
        return jsonify({"ok": True})

    # ---- carpetas de Soulseek guardadas (usuario + ruta remota) ----
    @bp.route("/api/storage/saved-folders", methods=["GET", "PUT"])
    def api_saved_folders():
        if request.method == "GET":
            data = get_metadata_value("saved_folders", [])
            return jsonify({"folders": data if isinstance(data, list) else []})
        data = request.get_json() or {}
        folders = []
        seen = set()
        for item in data.get("folders", []) if isinstance(data.get("folders"), list) else []:
            if not isinstance(item, dict):
                continue
            source = str(item.get("source") or "soulseek").strip()
            entry = {
                "source": source,
                "name": str(item.get("name", "")).strip()[:200],
                "savedAt": str(item.get("savedAt", ""))[:40],
            }
            if source == "soulseek":
                username = str(item.get("username", "")).strip()
                directory = str(item.get("directory", "")).strip()
                identity = (source, username, directory)
                if not username or not directory:
                    continue
                entry.update(username=username, directory=directory)
            elif source in {"youtube", "soundcloud"}:
                query = str(item.get("query", "")).strip()[:500]
                identity = (source, query)
                if not query:
                    continue
                entry["query"] = query
            else:
                continue
            if identity in seen:
                continue
            seen.add(identity)
            folders.append(entry)
        set_metadata_value("saved_folders", folders[:500])
        return jsonify({"ok": True})

    # ---- url history ----
    @bp.route("/api/storage/history", methods=["GET", "PUT", "DELETE"])
    def api_url_history():
        if request.method == "GET":
            return jsonify(load_url_history())
        if request.method == "DELETE":
            clear_url_history()
            return jsonify({"ok": True})
        data = request.get_json() or {}
        entries = data.get("entries", [])
        save_url_history(entries)
        return jsonify({"ok": True})

    # ---- search cache ----
    @bp.route("/api/storage/search-cache", methods=["GET", "PUT"])
    def api_search_cache():
        playlist_url = request.args.get("playlist_url") if request.method == "GET" else None
        if request.method == "GET":
            if not playlist_url:
                return jsonify({"searches": []})
            return jsonify({"searches": load_search_cache(playlist_url)})
        data = request.get_json() or {}
        playlist_url = data.get("playlist_url", "")
        searches = data.get("searches", [])
        if not playlist_url:
            return jsonify({"error": "Falta playlist_url"}), 400
        save_search_cache(playlist_url, searches)
        return jsonify({"ok": True})

    # ---- output folder preferences ----
    @bp.route("/api/storage/output-folder", methods=["GET", "PUT"])
    def api_output_folder():
        playlist_url = request.args.get("playlist_url") if request.method == "GET" else None
        if request.method == "GET":
            if not playlist_url:
                return jsonify({"folderName": None})
            return jsonify({"folderName": get_output_folder_pref(playlist_url)})
        data = request.get_json() or {}
        playlist_url = data.get("playlist_url", "")
        folder_name = data.get("folder_name", "")
        if not playlist_url:
            return jsonify({"error": "Falta playlist_url"}), 400
        set_output_folder_pref(playlist_url, folder_name)
        return jsonify({"ok": True})

    # ---- search preferences ----
    @bp.route("/api/storage/search-preferences", methods=["GET", "PUT"])
    def api_search_prefs():
        if request.method == "GET":
            return jsonify(load_search_prefs())
        data = request.get_json() or {}
        pick_mode = data.get("pickMode", "quality")
        format_pref = data.get("formatPref", "any")
        format_filters = data.get("formatFilters")
        min_bitrate = data.get("minBitrate")
        save_search_prefs(
            pick_mode,
            format_pref,
            format_filters if isinstance(format_filters, list) else None,
            min_bitrate=min_bitrate if isinstance(min_bitrate, int) and 0 <= min_bitrate <= 320 else 0,
        )
        return jsonify({"ok": True})

    return bp
