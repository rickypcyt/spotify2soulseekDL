"""File streaming and download endpoints for the downloads/previews dirs."""

from __future__ import annotations

import os
import subprocess
from typing import TYPE_CHECKING

from flask import Blueprint, abort, jsonify, request, send_file

from backend.audio_conversion import AudioConversionError, playable_path
from backend.fs_utils import audio_mimetype, safe_join, serve_file_range

if TYPE_CHECKING:
    from backend.runtime import RuntimeState


def create_blueprint(state: RuntimeState) -> Blueprint:
    bp = Blueprint("files", __name__)

    def _resolve(dir_key: str, rel: str) -> str:
        base = state.current_downloads_dir if dir_key == "downloads" else state.previews_dir
        return safe_join(base, rel)

    @bp.route("/api/file/download")
    def api_file_download():
        rel = request.args.get("path", "").strip()
        dir_key = request.args.get("dir", "downloads").strip()
        if not rel or dir_key not in {"downloads", "previews"}:
            abort(400)
        try:
            full = _resolve(dir_key, rel)
        except ValueError:
            abort(403)
        if not os.path.isfile(full):
            abort(404)
        return send_file(full, as_attachment=True, download_name=os.path.basename(full))

    @bp.route("/api/file/reveal", methods=["POST"])
    def api_file_reveal():
        data = request.get_json() or {}
        rel = str(data.get("path", "")).strip()
        dir_key = str(data.get("dir", "downloads")).strip()
        if not rel or dir_key not in {"downloads", "previews"}:
            return jsonify({"error": "Archivo o directorio inválido"}), 400
        try:
            full = _resolve(dir_key, rel)
        except ValueError:
            return jsonify({"error": "Path inválido"}), 403
        if not os.path.isfile(full):
            return jsonify({"error": "El archivo no existe"}), 404
        if os.name != "nt":
            return jsonify({"error": "Abrir el explorador está disponible en Windows"}), 501
        try:
            # Línea de comando completa: con una lista, Python escapa las comillas y
            # Explorer no encuentra la ruta cuando tiene espacios.
            subprocess.Popen(f'explorer.exe /select,"{os.path.normpath(full)}"')
            return jsonify({"ok": True})
        except OSError as exc:
            return jsonify({"error": str(exc)}), 500

    @bp.route("/api/file/stream")
    def api_file_stream():
        rel = request.args.get("path", "").strip()
        dir_key = request.args.get("dir", "downloads").strip()
        if not rel or dir_key not in {"downloads", "previews"}:
            abort(400)
        try:
            full = _resolve(dir_key, rel)
        except ValueError:
            abort(403)
        if not os.path.isfile(full):
            # Movido mientras sonaba: el reproductor sigue pidiendo la ruta vieja.
            moved_to = state.moved.resolve(dir_key, rel)
            if not moved_to:
                abort(404)
            try:
                full = _resolve("downloads", moved_to)
            except ValueError:
                abort(403)
            if not os.path.isfile(full):
                abort(404)
        try:
            playable = str(playable_path(full))
        except AudioConversionError as exc:
            state.logs.add(f"[audio] no se pudo preparar el audio: {exc}")
            return jsonify({"error": str(exc)}), 415
        return serve_file_range(playable, audio_mimetype(playable))

    return bp
