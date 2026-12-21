"""Configuration endpoints."""

from __future__ import annotations

import os
from typing import TYPE_CHECKING

from flask import Blueprint, jsonify, request

if TYPE_CHECKING:
    from backend.runtime import RuntimeState


def create_blueprint(state: RuntimeState) -> Blueprint:
    bp = Blueprint("config", __name__)

    @bp.route("/api/config")
    def api_get_config():
        data = state.config_store.get()
        data["downloads_dir"] = state.current_downloads_dir
        return jsonify(data)

    @bp.route("/api/system/pick-folder", methods=["POST"])
    def api_pick_folder():
        from backend import desktop

        data = request.get_json(silent=True) or {}
        try:
            path = desktop.pick_folder(str(data.get("initial") or "").strip())
        except Exception as exc:  # noqa: BLE001 - se informa a la interfaz
            return jsonify({"error": f"No se pudo abrir el selector: {exc}"}), 500
        return jsonify({"path": path or ""})

    @bp.route("/api/config", methods=["POST"])
    def api_update_config():
        data = request.get_json() or {}
        try:
            downloads_dir = str(data.get("downloads_dir", "")).strip()
            if downloads_dir:
                os.makedirs(downloads_dir, exist_ok=True)
                if not os.path.isdir(downloads_dir):
                    return jsonify({"error": "No es un directorio válido"}), 400
            shared_dir = str(data.get("shared_dir") or "").strip()
            if shared_dir and not os.path.isdir(shared_dir):
                return jsonify({"error": "La carpeta compartida no existe"}), 400
            # Una ruta de slskd vacía significa «automática»: no debe borrar la que
            # la app detectó o descargó (la web puede haber cargado la config antes).
            if not str(data.get("slskd_path") or "").strip():
                data.pop("slskd_path", None)
            before = state.config_store.get()
            before_downloads_dir = state.current_downloads_dir
            saved = state.config_store.update(data)
            state.set_downloads_dir(saved.get("downloads_dir") or state.current_downloads_dir)
            state.slskd.refresh_config()
            # slskd lee credenciales y carpetas (descargas y compartida) solo al arrancar:
            # si cambiaron, hay que reiniciar el proceso o seguiría con valores viejos.
            typed_password = str(data.get("soulseek_password") or "")
            credentials_changed = (
                bool(typed_password)
                or saved.get("soulseek_username") != before.get("soulseek_username")
            )
            # Si las credenciales acaban de validarse, slskd ya corre con ellas: no reiniciar otra vez.
            already_running = state.slskd.is_running_with(
                str(saved.get("soulseek_username") or "").strip(), typed_password or None
            )
            slskd_needs_restart = (
                (credentials_changed and not already_running)
                or saved.get("slskd_path") != before.get("slskd_path")
                or saved.get("shared_dir") != before.get("shared_dir")
                or state.current_downloads_dir != before_downloads_dir
            )
            if slskd_needs_restart:
                state.slskd.stop()
            state.slskd.start_from_config()
            state.logs.add("[config] Configuración actualizada desde la interfaz")
            saved["downloads_dir"] = state.current_downloads_dir
            return jsonify(saved)
        except Exception as exc:
            state.logs.add(f"[config] Error al guardar configuración: {exc}")
            return jsonify({"error": str(exc)}), 500

    @bp.route("/api/config/validate-soulseek", methods=["POST"])
    def api_validate_soulseek():
        """Validate Soulseek credentials against the live slskd login.

        Accepts optional ``{"username", "password"}`` to test values that have
        not been saved yet; empty fields fall back to the stored secrets.
        """
        data = request.get_json(silent=True) or {}
        username = data.get("username")
        password = data.get("password")
        result = state.slskd.validate_credentials(
            username=str(username).strip() if username else None,
            password=str(password) if password else None,
        )
        state.logs.add(f"[config] validación de credenciales Soulseek: {result.get('status')}")
        return jsonify(result)

    @bp.route("/api/config/downloads", methods=["POST"])
    def api_set_downloads_dir():
        data = request.get_json() or {}
        new_dir = data.get("downloads_dir", "").strip()
        if not new_dir:
            return jsonify({"error": "Falta ruta"}), 400
        try:
            os.makedirs(new_dir, exist_ok=True)
            if not os.path.isdir(new_dir):
                return jsonify({"error": "No es un directorio válido"}), 400
            state.set_downloads_dir(new_dir)
            state.config_store.update({"downloads_dir": new_dir})
            state.logs.add(f"[config] Carpeta de descargas: {new_dir}")
            return jsonify({"ok": True, "downloads_dir": new_dir})
        except Exception as e:
            return jsonify({"error": str(e)}), 500

    return bp
