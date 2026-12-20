"""Actualizar y reiniciar el programa desde la web (sin volver a descargar nada a mano)."""

from __future__ import annotations

import os
import threading
import time
from typing import TYPE_CHECKING

from flask import Blueprint, jsonify, request

from backend.paths import is_frozen
from backend.updater import (
    check_latest_release,
    PENDING,
    relaunch,
    target_exe_path,
)
from backend.youtube_service import _find_ytdlp, _update_ytdlp
from backend.version import APP_VERSION

if TYPE_CHECKING:
    from backend.runtime import RuntimeState


# La API de GitHub sin autenticar permite 60 consultas por hora y la web pregunta
# al cargar: se guarda la respuesta unos minutos.
_CHECK_TTL_SECONDS = 600
RESTART_FLAG = "--after-restart"


def create_blueprint(state: RuntimeState) -> Blueprint:
    bp = Blueprint("update", __name__)
    cache: dict = {"at": 0.0, "info": None}

    def cached_release(force: bool = False) -> dict | None:
        if force or cache["info"] is None or time.monotonic() - cache["at"] > _CHECK_TTL_SECONDS:
            cache["info"] = check_latest_release()
            cache["at"] = time.monotonic()
        return cache["info"]

    def exit_soon(action) -> None:
        """Responde primero y después ejecuta ``action`` y cierra este proceso."""

        def _run() -> None:
            time.sleep(1.0)  # dar tiempo a que la respuesta llegue al navegador
            try:
                state.slskd.stop()
            except Exception:
                pass
            action()
            os._exit(0)

        threading.Thread(target=_run, daemon=True).start()

    @bp.post("/api/app/restart")
    def api_app_restart():
        if not is_frozen():
            return jsonify({"error": "Solo disponible en el programa empaquetado (en desarrollo, reinicia dev.ps1)."}), 400
        # La instancia nueva espera a que esta libere el puerto (ver RESTART_FLAG).
        exit_soon(lambda: relaunch(target_exe_path(), "--from-web", RESTART_FLAG))
        state.logs.add("[app] Reinicio solicitado desde la web")
        return jsonify({"ok": True, "restarting": True})

    @bp.post("/api/app/focus")
    def api_app_focus():
        """Otra instancia (o la web) pidió abrir el programa: traer la ventana al frente."""
        from backend import desktop

        return jsonify({"ok": desktop.focus_window()})

    @bp.post("/api/app/quit")
    def api_app_quit():
        """Cerrar el programa (sin ventana, p. ej. si WebView2 no está disponible)."""
        if not is_frozen():
            return jsonify({"error": "Solo disponible en el programa empaquetado."}), 400
        exit_soon(lambda: None)
        state.logs.add("[app] Cierre solicitado desde la interfaz")
        return jsonify({"ok": True})

    @bp.route("/api/app/autostart", methods=["GET", "POST"])
    def api_app_autostart():
        """Iniciar con Windows (antes estaba en el menú de la bandeja)."""
        from backend import desktop

        available = is_frozen() and os.name == "nt"
        if request.method == "POST" and available:
            enabled = bool((request.get_json(silent=True) or {}).get("enabled"))
            try:
                desktop.set_autostart(enabled)
            except OSError as exc:
                return jsonify({"error": f"No se pudo cambiar el inicio con Windows: {exc}"}), 500
        return jsonify({"available": available, "enabled": available and desktop.autostart_enabled()})

    @bp.route("/api/app/mode", methods=["GET", "POST"])
    def api_app_mode():
        """Ventana propia o solo servidor (se aplica al reiniciar el programa)."""
        from backend import desktop

        available = is_frozen()
        if request.method == "POST":
            if not available:
                return jsonify({"error": "Solo disponible en el programa empaquetado."}), 400
            mode = str((request.get_json(silent=True) or {}).get("mode", ""))
            try:
                desktop.set_app_mode(mode)
            except (ValueError, OSError) as exc:
                return jsonify({"error": str(exc)}), 400
        return jsonify({"available": available, "mode": desktop.app_mode()})

    @bp.post("/api/slskd/restart")
    def api_slskd_restart():
        state.slskd.stop()
        started = state.slskd.ensure_available(wait_seconds=20)
        state.logs.add(f"[slskd] Reinicio desde la web: {'en marcha' if started else 'no arrancó'}")
        if not started:
            return jsonify({"ok": False, "error": state.slskd.unavailable_message()}), 502
        return jsonify({"ok": True})

    @bp.post("/api/ytdlp/update")
    def api_ytdlp_update():
        """Actualiza yt-dlp manualmente (útil cuando YouTube da 403)."""
        try:
            ytdlp = _find_ytdlp()
        except Exception as exc:
            return jsonify({"ok": False, "error": str(exc)}), 400
        if _update_ytdlp(ytdlp):
            state.logs.add("[ytdlp] Actualizado desde la web")
            return jsonify({"ok": True, "message": "yt-dlp actualizado correctamente"})
        return jsonify({"ok": False, "error": "No se pudo actualizar yt-dlp"}), 500

    @bp.get("/api/update/check")
    def api_update_check():
        info = cached_release(force=request.args.get("force") == "1")
        if info is None:
            return jsonify({
                "current": APP_VERSION,
                "latest": None,
                "update_available": False,
                "error": "No se pudo consultar GitHub (sin releases o sin conexión).",
            })
        return jsonify(info)

    @bp.get("/api/update/pending")
    def api_update_pending():
        """Estado de la actualización descargada en segundo plano."""
        return jsonify(PENDING.snapshot())

    @bp.post("/api/update")
    def api_update_apply():
        if not is_frozen():
            return jsonify({"error": "Solo disponible en el ejecutable empaquetado."}), 400
        info = cached_release(force=True)
        if info is None:
            return jsonify({"error": "No se pudo consultar GitHub."}), 502
        if not info["update_available"]:
            return jsonify({"ok": True, "updated": False, "message": "Ya estás en la última versión."})
        if not info["download_url"]:
            return jsonify({"error": "El release no incluye el zip de la aplicación."}), 502

        force = bool((request.get_json(silent=True) or {}).get("force"))
        if not PENDING.start(info, force=force):
            return jsonify({"error": "No se pudo iniciar la descarga."}), 502

        if PENDING.is_ready():
            return jsonify({"ok": True, "ready": True, "version": info["latest"],
                            "message": f"v{info['latest']} ya está descargada y lista para instalar."})
        state.logs.add(f"[update] Descargando v{info['latest']} en segundo plano...")
        return jsonify({"ok": True, "downloading": True, "version": info["latest"]})

    @bp.post("/api/update/install")
    def api_update_install():
        """Instala la actualización descargada (al cerrar o reiniciar)."""
        if not is_frozen():
            return jsonify({"error": "Solo disponible en el ejecutable empaquetado."}), 400
        relaunch = bool((request.get_json(silent=True) or {}).get("relaunch", True))
        if not PENDING.install(relaunch_app=relaunch):
            snap = PENDING.snapshot()
            return jsonify({"error": snap["install_error"] or snap["error"] or "No hay actualización lista para instalar."}), 400
        # El script espera a que este proceso termine, copia los archivos y (si
        # relaunch) vuelve a abrir el programa ya actualizado.
        exit_soon(lambda: None)
        state.logs.add(f"[update] Instalando v{PENDING.version} (relaunch={relaunch})...")
        return jsonify({"ok": True, "installing": True, "version": PENDING.version, "restarting": relaunch})

    return bp
