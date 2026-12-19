"""Acceso a la API local desde la interfaz web publicada (Vercel).

El exe corre un servidor en ``127.0.0.1``. La interfaz puede servirse desde el
propio servidor (mismo origen, sin cambios) o desde una web pública que llama a
la API local. Para que *otras* páginas que el usuario visite no puedan usar su
servidor, toda petición cruzada (``Sec-Fetch-Site: cross-site``/``same-site``)
debe venir de un origen permitido y llevar el token de emparejamiento.

- ``Host`` se valida contra loopback para bloquear *DNS rebinding*.
- El token vive en ``data/agent_token`` y se entrega a la web por el enlace que
  abre el exe al arrancar (``#pair=...``) o tras confirmar un diálogo nativo.
- Peticiones de mismo origen (la interfaz servida por el exe) y clientes que no
  son navegador (sin ``Sec-Fetch-Site``) no necesitan token.
"""

from __future__ import annotations

import hmac
import os
import secrets
import threading
from pathlib import Path
from typing import TYPE_CHECKING

from flask import Flask, Response, jsonify, request

from backend.version import APP_VERSION

if TYPE_CHECKING:
    from backend.runtime import RuntimeState

# La web app vive en /app (la raíz es la landing de descarga).
DEFAULT_WEB_URL = "https://spotify2soulseek-dl.vercel.app/app"
# Versión del protocolo web ↔ servidor. Súbela SOLO cuando un cambio en la API
# rompa la compatibilidad con la web publicada (y sube REQUIRED_AGENT_API en
# frontend/src/components/AgentGate.jsx). Así no importa si Vercel publica la web
# antes o después de que termine el release del exe.
AGENT_API_VERSION = 1
# Distinto en cada arranque: la web sabe cuándo terminó un reinicio o una actualización.
INSTANCE_ID = secrets.token_hex(8)
TOKEN_HEADER = "X-Agent-Token"
TOKEN_QUERY = "agent_token"
_LOOPBACK_HOSTS = {"127.0.0.1", "localhost", "::1", "[::1]"}
_PUBLIC_PATHS = {"/api/agent/ping", "/api/agent/pair"}


def web_url() -> str:
    """URL de la interfaz web publicada (configurable con ``SOULSEEK_WEB_URL``)."""
    return os.getenv("SOULSEEK_WEB_URL", DEFAULT_WEB_URL)


def _origin_of(url: str) -> str:
    from urllib.parse import urlparse

    parsed = urlparse(url)
    return f"{parsed.scheme}://{parsed.netloc}" if parsed.scheme and parsed.netloc else ""


def allowed_origins() -> set[str]:
    """Orígenes web que pueden hablar con la API local."""
    origins = {_origin_of(web_url()), "http://localhost:5317", "http://127.0.0.1:5317"}  # Vite de dev.ps1
    extra = os.getenv("SOULSEEK_WEB_ORIGINS", "")
    origins.update(o.strip().rstrip("/") for o in extra.split(",") if o.strip())
    origins.discard("")
    return origins


def load_or_create_token(path: Path) -> str:
    try:
        token = path.read_text(encoding="utf-8").strip()
        if len(token) >= 32:
            return token
    except OSError:
        pass
    token = secrets.token_urlsafe(32)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(token, encoding="utf-8")
    return token


def host_allowed(host_header: str) -> bool:
    bind_host = os.getenv("SOULSEEK_HOST", "127.0.0.1")
    if bind_host in ("0.0.0.0", "::"):
        return True  # escucha en la red a propósito: no se puede acotar el Host
    host = host_header.rsplit(":", 1)[0] if not host_header.startswith("[") else host_header.split("]")[0] + "]"
    extra = {h.strip() for h in os.getenv("SOULSEEK_ALLOWED_HOSTS", "").split(",") if h.strip()}
    return host.lower() in _LOOPBACK_HOSTS | extra | {bind_host}


def _is_cross_site() -> bool:
    site = request.headers.get("Sec-Fetch-Site")
    if site:
        # El navegador lo calcula respecto a la URL que pidió, así que es fiable
        # incluso tras un proxy que reescribe Host (Vite usa changeOrigin), donde
        # comparar Origin con Host daría un falso «cruzado» en los POST.
        return site in ("cross-site", "same-site")
    origin = request.headers.get("Origin")
    return bool(origin) and origin != request.host_url.rstrip("/")


def _ask_pair_dialog(origin: str) -> bool:
    """Diálogo nativo: ¿permitir que la web controle esta app?"""
    if os.getenv("SOULSEEK_AUTO_PAIR") == "1":
        return True
    if os.name != "nt":
        return False
    try:
        from backend.updater import _message_box

        MB_YESNO, MB_ICONQUESTION, MB_TOPMOST, IDYES = 0x4, 0x20, 0x40000, 6
        answer = _message_box(
            f"La página {origin} quiere conectarse a spotify2soulseek.\n\n"
            "Si la abriste tú para usar la aplicación, pulsa «Sí».\n"
            "Si no reconoces este aviso, pulsa «No».",
            "spotify2soulseek — Conectar interfaz web",
            MB_YESNO | MB_ICONQUESTION | MB_TOPMOST,
        )
        return answer == IDYES
    except (OSError, AttributeError, ImportError):
        return False


def install(app: Flask, state: RuntimeState) -> None:
    """Registra validación de acceso, CORS y los endpoints de emparejamiento."""
    token = load_or_create_token(state.settings.config_file.parent / "agent_token")
    state.agent_token = token
    pair_lock = threading.Lock()

    def _token_ok() -> bool:
        supplied = request.headers.get(TOKEN_HEADER) or request.args.get(TOKEN_QUERY) or ""
        return hmac.compare_digest(supplied.encode(), token.encode())

    @app.before_request
    def _guard():
        if not request.path.startswith("/api/"):
            return None
        if not host_allowed(request.host):
            return jsonify({"error": "Host no permitido"}), 403
        if not _is_cross_site():
            return None
        origin = request.headers.get("Origin")
        if origin and origin not in allowed_origins():
            return jsonify({"error": "Origen no permitido"}), 403
        if request.method == "OPTIONS":
            return Response(status=204)
        if request.path in _PUBLIC_PATHS:
            if not origin:
                return jsonify({"error": "Origen requerido"}), 403
            return None
        if not _token_ok():
            return jsonify({"error": "Servidor no emparejado con esta página", "code": "agent_unauthorized"}), 401
        return None

    @app.after_request
    def _cors(response: Response) -> Response:
        origin = request.headers.get("Origin")
        if origin and origin in allowed_origins() and request.path.startswith("/api/"):
            response.headers["Access-Control-Allow-Origin"] = origin
            response.headers["Access-Control-Allow-Headers"] = f"Content-Type, {TOKEN_HEADER}"
            response.headers["Access-Control-Allow-Methods"] = "GET, POST, PUT, PATCH, DELETE, OPTIONS"
            response.headers["Access-Control-Expose-Headers"] = "Content-Disposition, Content-Length"
            response.headers["Access-Control-Max-Age"] = "600"
            # Private/Local Network Access de Chrome (web pública → loopback).
            response.headers["Access-Control-Allow-Private-Network"] = "true"
            response.headers.add("Vary", "Origin")
        return response

    @app.get("/api/agent/ping")
    def agent_ping():
        return jsonify({
            "app": "spotify2soulseek",
            "version": APP_VERSION,
            "api": AGENT_API_VERSION,
            "instance": INSTANCE_ID,
            "paired": _token_ok(),
        })

    @app.post("/api/agent/pair")
    def agent_pair():
        origin = request.headers.get("Origin") or ""
        if not pair_lock.acquire(blocking=False):
            return jsonify({"error": "Ya hay una solicitud de conexión abierta en tu PC."}), 409
        try:
            accepted = _ask_pair_dialog(origin)
        finally:
            pair_lock.release()
        if not accepted:
            return jsonify({"error": "Conexión rechazada en el PC."}), 403
        return jsonify({"token": token, "version": APP_VERSION})


def pairing_url(state: RuntimeState, api_base: str) -> str:
    """Enlace que abre la web ya emparejada con este servidor."""
    from urllib.parse import quote

    return f"{web_url()}#pair={quote(state.agent_token)}&api={quote(api_base, safe='')}"
