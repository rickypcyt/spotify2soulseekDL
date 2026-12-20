"""Página principal: el build de React (la interfaz de la ventana del programa).

El exe lo lleva dentro (frontend/dist) y su ventana carga http://127.0.0.1:5000.
Desde el código se usa dev.ps1 (Vite, http://localhost:5317) o un build local.
"""

from __future__ import annotations

import os
from typing import TYPE_CHECKING

from flask import Blueprint, jsonify, request, send_file

from backend.agent_access import host_allowed

if TYPE_CHECKING:
    from backend.runtime import RuntimeState


def create_blueprint(state: RuntimeState) -> Blueprint:
    bp = Blueprint("pages", __name__)

    @bp.route("/")
    @bp.route("/settings")
    @bp.route("/logs")
    @bp.route("/library")
    @bp.route("/folders")
    @bp.route("/mixer")
    @bp.route("/soulseek")
    @bp.route("/youtube")
    @bp.route("/soundcloud")
    @bp.route("/bandcamp")
    def index():
        # Anti DNS rebinding: la interfaz solo se sirve a hosts locales.
        if not host_allowed(request.host):
            return jsonify({"error": "Host no permitido"}), 403
        index_html = os.path.join(str(state.settings.dist_dir), "index.html")
        if not os.path.exists(index_html):
            return "No se encontro el build de React. Usa dev.ps1 o corre 'npm run build' en frontend/", 404
        return send_file(index_html)

    return bp
