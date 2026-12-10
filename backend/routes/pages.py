"""Página principal.

- Release (exe): la interfaz es la web publicada (Vercel). Quien abra el
  servidor local en el navegador es redirigido a ella, ya emparejado.
- Desarrollo (desde fuente): se sirve el build local de React, si existe.
  Lo habitual en dev es Vite (``dev.ps1``, http://localhost:5173).
"""

from __future__ import annotations

import os
from typing import TYPE_CHECKING

from flask import Blueprint, jsonify, redirect, request, send_file

from backend import paths
from backend.agent_access import host_allowed, pairing_url

if TYPE_CHECKING:
    from backend.runtime import RuntimeState


def create_blueprint(state: RuntimeState) -> Blueprint:
    bp = Blueprint("pages", __name__)

    @bp.route("/")
    @bp.route("/settings")
    @bp.route("/logs")
    @bp.route("/library")
    def index():
        if paths.is_frozen():
            # La redirección lleva el token: solo para Host local (anti DNS rebinding).
            if not host_allowed(request.host):
                return jsonify({"error": "Host no permitido"}), 403
            return redirect(pairing_url(state, request.host_url.rstrip("/")))
        index_html = os.path.join(str(state.settings.dist_dir), "index.html")
        if not os.path.exists(index_html):
            return "No se encontro el build de React. Usa dev.ps1 o corre 'npm run build' en frontend/", 404
        return send_file(index_html)

    return bp
