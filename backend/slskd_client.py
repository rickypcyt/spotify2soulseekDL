"""slskd HTTP client, process supervisor and transfer/search tracking.

All communication with the local slskd daemon goes through this module. It
also owns the in-process state for active searches and pending downloads that
previously lived as loose module-level globals in ``spotify_web``.
"""

from __future__ import annotations

import glob
import os
import secrets
import shutil
import socket
import subprocess
import threading
import time
import uuid
from typing import TYPE_CHECKING, Any
from urllib.parse import quote

import requests

from backend.database import record_completed_download
from backend.fs_utils import safe_dirname, safe_folder_path
from backend.paths import data_dir

if TYPE_CHECKING:
    from backend.runtime import RuntimeState

MAX_SEARCH_QUERY_LENGTH = 200
# Puerto de escucha de Soulseek. El de slskd (50300) cae dentro del rango
# dinámico de Windows, que Hyper-V/WSL/Docker reservan por bloques: si está
# reservado slskd se cierra al arrancar. Se prueban alternativas fuera de ese
# rango (2234 es el clásico de Soulseek).
DEFAULT_LISTEN_PORT = 50300
FALLBACK_LISTEN_PORTS = (2234, 2235, 2236, 2237, 2238, 2239, 2240, 2241, 2242, 2243)
# Búsquedas simultáneas en slskd. Más no acelera "buscar todas": satura la red,
# el servidor de Soulseek puede expulsar por flood y cada sondeo pesa más.
MAX_ACTIVE_SEARCHES = 6
# Límite de archivos por búsqueda: de sobra para elegir el mejor y mantiene
# las respuestas (y la UI) ligeras con canciones muy populares.
SEARCH_FILE_LIMIT = 1500
# slskd reinicia este temporizador con cada respuesta: la búsqueda acaba tras
# este tiempo sin respuestas nuevas. Las útiles llegan casi todas en 5-10 s.
SEARCH_TIMEOUT_MS = 15000
# Usuarios que responden: de sobra para elegir fuente y corta antes las populares.
SEARCH_RESPONSE_LIMIT = 200
# Estado online/offline de usuarios: se cachea para no preguntar a slskd en cada render.
USER_STATUS_TTL_SECONDS = 120
# Mayor que la duración real de una búsqueda popular (el timeout se reinicia).
MAX_SEARCH_LIFETIME_SECONDS = 90
SEARCH_QUEUE_TIMEOUT_SECONDS = 120
# Tras un wait de login fallido, los siguientes intentos fallan rápido durante
# este intervalo (en vez de bloquear otros ~15s cada uno) mientras slskd no se
# loguee. Así una búsqueda masiva no inmoviliza la cola durante un outage.
LOGIN_RETRY_COOLDOWN_SECONDS = 20
_TERMINAL_SEARCH_STATES = {"completed", "complete", "finished", "failed", "error", "cancelled", "canceled"}
_COMPLETED_TRANSFER_STATES = {"completed", "complete", "succeeded", "finished"}
# Estados de slskd en los que el archivo todavía no está en disco.
_ACTIVE_TRANSFER_WORDS = ("queued", "requested", "initializing", "inprogress")
_FAILED_TRANSFER_WORDS = ("errored", "rejected", "timedout", "failed", "aborted", "cancelled", "canceled")
# Las descargas terminadas se mueven a su carpeta desde el backend, aunque la
# interfaz esté cerrada: un hilo revisa las pendientes cada tantos segundos.
DOWNLOAD_WATCH_INTERVAL_SECONDS = 3
# Una descarga pendiente que slskd ya no conoce (cancelada y borrada) se olvida tras esto.
DOWNLOAD_MISSING_GRACE_SECONDS = 120
# Carpeta de último recurso: una descarga nunca se queda en temporales.
DEFAULT_DOWNLOAD_FOLDER = "Soulseek"
# Campos de una transferencia de slskd que la interfaz usa para informar del estado.
_TRANSFER_DETAIL_KEYS = (
    "id", "state", "percentComplete", "bytesRemaining", "bytesTransferred",
    "averageSpeed", "currentSpeed", "placeInQueue", "exception",
)
# Cada cuánto se pregunta al otro usuario por nuestro puesto en su cola.
QUEUE_POSITION_REFRESH_SECONDS = 20
# Transferencias terminadas (bien o mal) que se devuelven al panel de descargas.
MAX_FINISHED_TRANSFERS = 30


def _transfer_succeeded(state: Any) -> bool:
    """slskd da estados compuestos: «Completed, Succeeded», «Completed, Errored»…"""
    parts = {part.strip().lower() for part in str(state or "").split(",") if part.strip()}
    if "succeeded" in parts:
        return True
    return bool(parts) and parts <= _COMPLETED_TRANSFER_STATES


def _transfer_failed(state: Any) -> bool:
    text = str(state or "").lower()
    return any(word in text for word in _FAILED_TRANSFER_WORDS)


def _trim_dict(data: dict, limit: int) -> None:
    """Quita las entradas más antiguas (orden de inserción) hasta dejar ``limit``."""
    while len(data) > limit:
        data.pop(next(iter(data)))


class SlskdClient:
    """Wraps the slskd REST API and the optional local process."""

    def __init__(self, state: RuntimeState) -> None:
        self.state = state
        config = state.config_store.get()
        self.url: str = config.get("slskd_url") or state.settings.slskd_url
        self.key: str = state.config_store.get_secret("slskd_api_key")
        self.process: subprocess.Popen | None = None
        self._started_at: float = 0.0
        self._last_diagnostics_error: str = ""
        # Active search tracking (replaces ACTIVE_SEARCH_IDS / ACTIVE_SEARCH_STARTED).
        self.active_search_ids: set[str] = set()
        self.active_search_started: dict[str, float] = {}
        # Cola de búsquedas: las peticiones esperan a que se libere un slot.
        self._search_slot = threading.Condition()
        # username -> (presence, momento de la consulta); ver USER_STATUS_TTL_SECONDS.
        self._user_status_cache: dict[str, tuple[str, float]] = {}
        # Última vez que se pidió al otro usuario nuestro puesto en su cola, por transferencia.
        self._queue_position_checked: dict[str, float] = {}
        # Cooldown tras un wait de login fallido (ver LOGIN_RETRY_COOLDOWN_SECONDS).
        self._login_wait_failed_at: float = 0.0
        # Pending download tracking (replaces PENDING_DOWNLOADS / *_FOLDERS / *_METADATA).
        self.pending_folders: dict[tuple[str, str], str | None] = {}
        self.pending_metadata: dict[tuple[str, str], dict[str, str]] = {}
        # Para el panel de descargas: tipo de cada transferencia pedida (download/preview)
        # y datos de las descargas ya guardadas (canción, ruta final). Acotados.
        self.transfer_kinds: dict[tuple[str, str], str] = {}
        self.finished_downloads: dict[tuple[str, str], dict[str, str]] = {}
        # Mover el archivo terminado: lo hacen tanto el hilo vigilante como la interfaz.
        self._finalize_lock = threading.Lock()
        self._pending_since: dict[tuple[str, str], float] = {}
        self._watcher: threading.Thread | None = None
        self._watcher_lock = threading.Lock()
        # Credenciales con las que se lanzó el proceso slskd actual (o None).
        self._running_credentials: tuple[str, str] | None = None
        # Handle del log de salida de slskd (data/slskd.log) para diagnósticos.
        self._log_handle = None

    # ------------------------------------------------------------------
    # Configuration / process management
    # ------------------------------------------------------------------
    def headers(self) -> dict[str, str]:
        return {"X-API-Key": self.key, "Content-Type": "application/json"}

    def refresh_config(self) -> None:
        """Re-read slskd URL/key from the config store (after a config update)."""
        config = self.state.config_store.get()
        self.url = config.get("slskd_url") or self.state.settings.slskd_url
        self.key = self.state.config_store.get_secret("slskd_api_key")

    def _ensure_api_key(self) -> str:
        if self.key:
            return self.key
        generated = secrets.token_hex(32)
        self.state.config_store.update({"slskd_api_key": generated})
        self.key = generated
        self.state.logs.add("[slskd] API key generada y guardada en el almacén seguro")
        return self.key

    def start_from_config(
        self,
        soulseek_username: str | None = None,
        soulseek_password: str | None = None,
    ) -> bool:
        """Start the managed slskd process.

        ``soulseek_username``/``soulseek_password`` override the stored secrets
        (empty values fall back to the stored ones); slskd only reads its
        Soulseek credentials from the environment at process start.
        """
        path = self.state.config_store.get().get("slskd_path", "")
        if not path or not os.path.isfile(path):
            path = self._recover_slskd_path()
            if not path:
                return False
        if self.process and self.process.poll() is None:
            return True
        previews_dir = self.state.previews_dir
        os.makedirs(previews_dir, exist_ok=True)
        incomplete_dir = os.path.join(previews_dir, ".incomplete")
        webroot_dir = os.path.join(os.path.dirname(path), "wwwroot")
        os.makedirs(incomplete_dir, exist_ok=True)
        try:
            os.makedirs(webroot_dir, exist_ok=True)
        except OSError:
            # slskd corre --headless: la webroot es opcional y el directorio
            # puede ser de solo lectura (p. ej. Program Files).
            pass
        api_key = self._ensure_api_key()
        listen_port = self._pick_listen_port()
        username = soulseek_username or self.state.config_store.get_secret("soulseek_username") or ""
        password = soulseek_password or self.state.config_store.get_secret("soulseek_password") or ""
        environment = os.environ.copy()
        environment.update(
            {
                "SLSKD_SLSK_USERNAME": username,
                "SLSKD_SLSK_PASSWORD": password,
                "SLSKD__WEB__HTTPS__DISABLED": "true",
                "SLSKD__WEB__CONTENT_PATH": webroot_dir,
                "SLSKD_NO_HTTPS": "true",
                "SLSKD__WEB__AUTHENTICATION__API_KEYS__SOULSEEK_WEB__KEY": api_key,
                "SLSKD__WEB__AUTHENTICATION__API_KEYS__SOULSEEK_WEB__ROLE": "administrator",
                "SLSKD__WEB__AUTHENTICATION__API_KEYS__SOULSEEK_WEB__CIDR": "127.0.0.1/32,::1/128",
            }
        )
        self._close_log_handle()
        log_handle = None
        try:
            log_handle = open(data_dir() / "slskd.log", "a", encoding="utf-8", errors="replace")
            log_handle.write(f"\n=== arranque slskd {time.strftime('%Y-%m-%d %H:%M:%S')} ===\n")
            log_handle.flush()
        except OSError:
            log_handle = None
        command = [
            path,
            "--headless",
            "--downloads",
            previews_dir,
            "--incomplete",
            incomplete_dir,
            "--slsk-listen-port",
            str(listen_port),
        ]
        # Carpeta que compartimos con Soulseek: muchos usuarios no dejan descargar
        # a quien no comparte nada.
        shared_dir = str(self.state.config_store.get().get("shared_dir") or "").strip()
        if shared_dir and os.path.isdir(shared_dir):
            command += ["--shared", shared_dir]
        self.process = subprocess.Popen(
            command,
            env=environment,
            stdout=log_handle if log_handle else subprocess.DEVNULL,
            stderr=subprocess.STDOUT if log_handle else subprocess.DEVNULL,
        )
        self._log_handle = log_handle
        self._running_credentials = (username, password)
        self._started_at = time.monotonic()
        self.state.logs.add("[slskd] Servicio iniciado desde la configuración local")
        return True

    @staticmethod
    def _port_free(port: int) -> bool:
        """True si se puede escuchar en ``port`` (no usado ni reservado por Windows)."""
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as probe:
            try:
                probe.bind(("0.0.0.0", port))
            except OSError:
                return False
        return True

    def _pick_listen_port(self) -> int:
        """Puerto de escucha de Soulseek para slskd: el último que funcionó, el
        de por defecto o una alternativa. Se guarda para que no cambie entre
        arranques (importa si el usuario lo tiene abierto en el router)."""
        saved = self.state.config_store.get().get("slsk_listen_port")
        candidates = [saved] if saved else []
        candidates += [DEFAULT_LISTEN_PORT, *FALLBACK_LISTEN_PORTS]
        for port in candidates:
            if self._port_free(port):
                if port != saved:
                    self.state.config_store.update({"slsk_listen_port": port})
                    if port != DEFAULT_LISTEN_PORT:
                        self.state.logs.add(
                            f"[slskd] Puerto {DEFAULT_LISTEN_PORT} no disponible (reservado por Windows "
                            f"o en uso); Soulseek escuchará en el {port}"
                        )
                return port
        # Ninguno libre: que el sistema asigne uno.
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as probe:
            probe.bind(("0.0.0.0", 0))
            port = probe.getsockname()[1]
        self.state.logs.add(f"[slskd] Sin puertos fijos libres; Soulseek escuchará en el {port}")
        return port

    def _recover_slskd_path(self) -> str:
        """La ruta configurada falta o no existe: busca un slskd.exe ya instalado
        (junto al exe, en vendor/...) y la vuelve a guardar."""
        from backend.bootstrap import search_slskd_everywhere

        found = search_slskd_everywhere()
        if not found:
            self.state.logs.add("[slskd] No se encontró slskd.exe: reinicia la app para descargarlo")
            return ""
        self.state.config_store.update({"slskd_path": str(found)})
        self.state.logs.add(f"[slskd] Ruta de slskd recuperada: {found}")
        return str(found)

    def _close_log_handle(self) -> None:
        if self._log_handle:
            try:
                self._log_handle.close()
            except OSError:
                pass
            self._log_handle = None

    def stop(self) -> None:
        if not self.process or self.process.poll() is not None:
            self._close_log_handle()
            return
        self.process.terminate()
        try:
            self.process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            self.process.kill()
            self.process.wait()
        self._running_credentials = None
        self._close_log_handle()

    def ensure_available(self, wait_seconds: float = 8) -> bool:
        """Start the configured slskd and wait briefly for its HTTP API to listen."""
        try:
            started_or_running = self.start_from_config()
        except Exception as exc:
            self.state.logs.add(f"[slskd] No se pudo iniciar: {exc}")
            return False

        deadline = time.monotonic() + wait_seconds
        while time.monotonic() < deadline:
            try:
                # Any HTTP response proves the service is listening; auth/status is
                # handled by the actual API request afterward.
                requests.get(self.url, headers=self.headers(), timeout=1)
                return True
            except requests.RequestException:
                if started_or_running and self.process and self.process.poll() is not None:
                    self.state.logs.add(f"[slskd] El proceso terminó durante el arranque (código {self.process.returncode})")
                    break
                time.sleep(0.25)
        return False

    def reachable(self) -> bool:
        try:
            requests.get(self.url, headers=self.headers(), timeout=1)
            return True
        except requests.RequestException:
            return False

    def server_state(self) -> dict[str, Any]:
        """Return slskd's Soulseek server connection state ({} if unavailable)."""
        try:
            response = requests.get(f"{self.url}/api/v0/server", headers=self.headers(), timeout=2)
            if response.ok:
                return response.json()
        except requests.RequestException:
            pass
        return {}

    def server_logged_in(self) -> bool:
        """True when slskd is connected AND logged in to the Soulseek server."""
        return self._is_logged_in(self.server_state())

    @staticmethod
    def _is_logged_in(data: dict[str, Any]) -> bool:
        return bool(data.get("isLoggedIn")) or "LoggedIn" in str(data.get("state", ""))

    def reconnect_server(self) -> bool:
        """Kick slskd's connection watchdog to (re)connect to the Soulseek server."""
        try:
            response = requests.put(f"{self.url}/api/v0/server", headers=self.headers(), timeout=5)
            return response.ok
        except requests.RequestException:
            return False

    def wait_for_server_login(self, timeout_seconds: float = 15) -> bool:
        """Wait until slskd finishes logging in to the Soulseek server.

        slskd's HTTP API responds before the Soulseek login completes; searches
        issued in that window fail with 409. If slskd is fully disconnected we
        kick its connection watchdog (it does not always retry on its own).
        After a failed wait, calls fail fast during LOGIN_RETRY_COOLDOWN_SECONDS
        so a batch of queued searches does not stall ~15s per item.
        """
        if self._login_wait_failed_at and (
            time.monotonic() - self._login_wait_failed_at < LOGIN_RETRY_COOLDOWN_SECONDS
        ):
            return self.server_logged_in()
        reconnect_attempted = False
        deadline = time.monotonic() + timeout_seconds
        while True:
            data = self.server_state()
            if self._is_logged_in(data):
                self._login_wait_failed_at = 0.0
                return True
            if (
                not reconnect_attempted
                and data
                and "Disconnected" in str(data.get("state", ""))
                and not data.get("isTransitioning")
            ):
                reconnect_attempted = True
                self.state.logs.add("[slskd] Servidor desconectado; solicitando reconexión")
                self.reconnect_server()
            if time.monotonic() >= deadline:
                self._login_wait_failed_at = time.monotonic()
                return False
            time.sleep(0.5)

    def is_running_with(self, username: str, password: str | None = None) -> bool:
        """True si el slskd gestionado por la app ya corre con estas credenciales."""
        if self.process is None or self.process.poll() is not None or self._running_credentials is None:
            return False
        running_user, running_password = self._running_credentials
        return running_user == username and (not password or running_password == password)

    def validate_credentials(
        self,
        username: str | None = None,
        password: str | None = None,
        timeout_seconds: float = 25,
    ) -> dict[str, Any]:
        """Validate Soulseek credentials by observing slskd's server login.

        slskd only takes Soulseek credentials via environment at process start,
        so when explicit credentials are provided and the process is managed by
        this app, it is restarted with them. With an external slskd (one this
        app did not launch) the credentials cannot be changed — only the
        current login state is evaluated.

        ``status`` in the result is one of:

        - ``valid``: logged in to the Soulseek server.
        - ``invalid``: the server was reached but the login never completed
          (credentials most likely rejected).
        - ``unreachable``: no TCP session with the server was ever established
          (network/firewall/port 2271, or server down).
        - ``missing``: no username/password available to test.
        - ``slskd_down``: the slskd HTTP API did not come up.
        """
        username = (username or self.state.config_store.get_secret("soulseek_username") or "").strip()
        password = password or self.state.config_store.get_secret("soulseek_password") or ""
        if not username or not password:
            return {
                "ok": False,
                "status": "missing",
                "message": "Falta el usuario o la contraseña de Soulseek.",
            }

        managed = self.process is not None and self.process.poll() is None
        external = not managed and self.reachable()
        if external:
            # slskd no gestionado por la app: no podemos cambiar sus credenciales.
            self.reconnect_server()
        else:
            if managed and self._running_credentials == (username, password):
                self.reconnect_server()
            else:
                self.stop()
                if not self.start_from_config(username, password):
                    return {
                        "ok": False,
                        "status": "slskd_down",
                        "managed": True,
                        "message": self.unavailable_message(),
                    }
            deadline = time.monotonic() + 15
            while time.monotonic() < deadline:
                if self.reachable():
                    break
                if self.process and self.process.poll() is not None:
                    break
                time.sleep(0.25)
            if not self.reachable():
                return {
                    "ok": False,
                    "status": "slskd_down",
                    "managed": not external,
                    "message": self.unavailable_message(),
                }
            self.reconnect_server()

        # Observar el handshake: el servidor acepta el TCP ("Connected") antes de
        # validar el login ("LoggedIn"). Si se alcanza Connected sin llegar a
        # LoggedIn durante el intervalo, el login fue rechazado.
        saw_connected = False
        last_state = ""
        deadline = time.monotonic() + timeout_seconds
        while time.monotonic() < deadline:
            data = self.server_state()
            last_state = str(data.get("state") or last_state)
            parts = {part.strip() for part in last_state.split(",")}
            if data.get("isLoggedIn") or "LoggedIn" in parts:
                self._login_wait_failed_at = 0.0
                return {
                    "ok": True,
                    "status": "valid",
                    "managed": not external,
                    "state": last_state,
                    "message": f"Credenciales válidas: sesión iniciada como {username}.",
                }
            if data.get("isConnected") or "Connected" in parts:
                saw_connected = True
            time.sleep(0.5)

        note = "" if not external else " Nota: slskd es externo a la app; se evaluaron sus propias credenciales."
        if saw_connected:
            return {
                "ok": False,
                "status": "invalid",
                "managed": not external,
                "state": last_state,
                "message": (
                    "El servidor de Soulseek respondió pero el inicio de sesión no se completó; "
                    "lo más probable es que el usuario o la contraseña sean incorrectos." + note
                ),
            }
        return {
            "ok": False,
            "status": "unreachable",
            "managed": not external,
            "state": last_state,
            "message": (
                "slskd no consiguió conectar con el servidor de Soulseek. "
                "No se pueden validar las credenciales: revisa la red "
                "(el puerto saliente 2271 debe ser alcanzable)." + note
            ),
        }

    def unavailable_message(self) -> str:
        configured_path = self.state.config_store.get().get("slskd_path", "")
        if configured_path:
            return (
                f"No se pudo conectar con slskd en {self.url}. "
                "Verifica que slskd esté iniciado y que la URL/API key sean correctas."
            )
        return (
            f"slskd no está disponible en {self.url}. "
            "Configura la ruta de slskd.exe en 'Configuración local' o inicia slskd manualmente."
        )

    # ------------------------------------------------------------------
    # Search
    # ------------------------------------------------------------------
    def _prune_active_searches_locked(self) -> bool:
        """Olvida búsquedas demasiado antiguas. Devuelve True si liberó alguna."""
        cutoff = time.monotonic() - MAX_SEARCH_LIFETIME_SECONDS
        expired = [search_id for search_id, started in list(self.active_search_started.items()) if started < cutoff]
        for search_id in expired:
            self.active_search_started.pop(search_id, None)
            self.active_search_ids.discard(search_id)
        return bool(expired)

    def _prune_active_searches(self) -> None:
        if self._prune_active_searches_locked():
            with self._search_slot:
                self._search_slot.notify_all()

    @staticmethod
    def normalize_search(data: dict[str, Any]) -> dict[str, Any]:
        """Convert a slskd search response into the shape the frontend expects."""
        flat = []
        responses = data.get("responses", [])
        if isinstance(responses, dict):
            responses = responses.get("responses", [])
        for resp in responses if isinstance(responses, list) else []:
            username = resp.get("username") or resp.get("peer")
            upload_speed = resp.get("uploadSpeed") or resp.get("speed") or 0
            # Disponibilidad: hueco libre = empieza al momento; si no, cuántos hay en su cola.
            free_slot = resp.get("hasFreeUploadSlot")
            queue_length = resp.get("queueLength")
            for f in resp.get("files", []):
                flat.append({
                    "username": username,
                    "filename": f.get("filename") or f.get("name") or f.get("path"),
                    "size": f.get("size"),
                    # slskd da kbps (bitRate); la interfaz espera bps. Sin pérdida no trae bitRate.
                    "bitrate": (f.get("bitRate") or 0) * 1000 or None,
                    "bitDepth": f.get("bitDepth"),
                    "sampleRate": f.get("sampleRate"),
                    "length": f.get("length"),
                    "extension": f.get("extension"),
                    "speed": upload_speed,
                    "freeSlot": free_slot if isinstance(free_slot, bool) else None,
                    "queueLength": queue_length if isinstance(queue_length, int) else None,
                })
        flat.sort(key=lambda x: x.get("speed", 0), reverse=True)
        data["resultsCount"] = len(flat)
        data["results"] = flat
        data["searchId"] = data.get("id")
        data["query"] = data.get("searchText")
        data["status"] = "completed" if data.get("isComplete") else data.get("state") or data.get("status")
        data["responseCount"] = data.get("responseCount", 0)
        # Las respuestas crudas ya están aplanadas en "results": no se reenvían.
        data.pop("responses", None)
        return data

    def create_search(self, query: str) -> tuple[dict[str, Any], int]:
        """POST a new search. Returns (json_body, status_code).

        Si hay demasiadas búsquedas activas, espera a que se libere un slot
        en vez de devolver un error 429.
        """
        if not self.ensure_available():
            message = self.unavailable_message()
            self.state.logs.add(f"[slskd] {message}")
            return {"error": message, "status": "unavailable"}, 503
        # La API de slskd responde antes de completar el login en el servidor
        # de Soulseek; buscar en ese intervalo devuelve 409.
        if not self.wait_for_server_login():
            server_state = str(self.server_state().get("state") or "desconocido")
            message = (
                f"slskd no está logueado en el servidor de Soulseek ({server_state}). "
                "Reintenta en unos segundos; si persiste, revisa tu red: el puerto "
                "saliente 2271 debe ser alcanzable (VPN/firewall)."
            )
            self.state.logs.add(f"[slskd] {message}")
            return {"error": message, "status": "connecting"}, 503
        # Cola de búsquedas: esperar a que haya un slot libre.
        self._prune_active_searches()
        search_id = str(uuid.uuid4())
        deadline = time.monotonic() + SEARCH_QUEUE_TIMEOUT_SECONDS
        with self._search_slot:
            while len(self.active_search_ids) >= MAX_ACTIVE_SEARCHES:
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    self.state.logs.add("[slskd] Tiempo de espera agotado en la cola de búsquedas")
                    return {"error": "Tiempo de espera agotado esperando un slot de búsqueda"}, 503
                # Despertar cada pocos segundos: si nadie sondea una búsqueda
                # (pestaña cerrada), su slot se libera por antigüedad.
                self._search_slot.wait(timeout=min(remaining, 5))
                self._prune_active_searches_locked()
            self.active_search_ids.add(search_id)
            self.active_search_started[search_id] = time.monotonic()
        try:
            response = requests.post(
                f"{self.url}/api/v0/searches",
                headers=self.headers(),
                json={
                    "id": search_id,
                    "searchText": query,
                    "searchTimeout": SEARCH_TIMEOUT_MS,
                    "fileLimit": SEARCH_FILE_LIMIT,
                    "responseLimit": SEARCH_RESPONSE_LIMIT,
                },
                timeout=10,
            )
        except requests.RequestException as exc:
            self.active_search_ids.discard(search_id)
            self.active_search_started.pop(search_id, None)
            self.state.logs.add(f"[slskd] Error de conexión: {exc}")
            return {"error": f"Error de conexión: {exc}"}, 500
        try:
            data = response.json()
            if not response.ok:
                self.state.logs.add(f"[slskd] búsqueda '{query}' rechazada {response.status_code}: {data}")
                self.active_search_ids.discard(search_id)
                self.active_search_started.pop(search_id, None)
                if response.status_code == 409:
                    message = (
                        "slskd perdió la sesión con el servidor de Soulseek o aún "
                        "está conectando. Reintenta en unos segundos."
                    )
                    return {"error": message, "details": data, "status": "connecting"}, 409
                return {"error": f"Error {response.status_code}", "details": data}, response.status_code
            self.state.logs.add(f"[slskd] buscando: {query}")
            data = self.normalize_search(data)
            data["searchId"] = search_id
            return {
                "searchId": search_id,
                "query": data["query"],
                "resultsCount": data["resultsCount"],
            }, 200
        except Exception:
            self.active_search_ids.discard(search_id)
            self.active_search_started.pop(search_id, None)
            text = response.text
            self.state.logs.add(f"[slskd] {response.status_code}: {text[:500]}")
            return {"error": f"Error {response.status_code}: {text[:500]}"}, response.status_code

    def cancel_search(self, search_id: str) -> tuple[dict[str, Any], int]:
        self.active_search_ids.discard(search_id)
        self.active_search_started.pop(search_id, None)
        with self._search_slot:
            self._search_slot.notify()
        try:
            response = requests.delete(
                f"{self.url}/api/v0/searches/{search_id}",
                headers=self.headers(),
                timeout=10,
            )
            if not response.ok and response.status_code not in {404, 405}:
                return {"error": f"slskd {response.status_code}"}, response.status_code
        except Exception as exc:
            self.state.logs.add(f"[slskd] DELETE search error: {exc}")
        return {"ok": True, "cancelled": True}, 200

    def get_search(self, search_id: str, light: bool = False) -> tuple[dict[str, Any], int]:
        """Estado de una búsqueda. ``light``: sin resultados (solo progreso), para sondear barato."""
        try:
            state_resp = requests.get(
                f"{self.url}/api/v0/searches/{search_id}",
                headers=self.headers(),
                params={"includeResponses": "false" if light else "true"},
                timeout=10,
            )
            if not state_resp.ok:
                self.state.logs.add(f"[slskd] GET state {state_resp.status_code}: searchId={search_id}")
                return {"error": f"slskd {state_resp.status_code}", "status": "error"}, state_resp.status_code
            data = state_resp.json()
            if light:
                data.pop("responses", None)
                file_count = int(data.get("fileCount") or 0)
                data = self.normalize_search(data)
                data["resultsCount"] = file_count
                data["light"] = True
                self._release_if_terminal(search_id, data)
                return data, 200
            if not data.get("responses"):
                try:
                    resp = requests.get(
                        f"{self.url}/api/v0/searches/{search_id}/responses",
                        headers=self.headers(),
                        timeout=10,
                    )
                    if resp.ok:
                        response_data = resp.json()
                        data["responses"] = (
                            response_data.get("responses", [])
                            if isinstance(response_data, dict)
                            else response_data
                        )
                except Exception as e:
                    self.state.logs.add(f"[slskd] GET responses error: {e}")
            data = self.normalize_search(data)
            self._release_if_terminal(search_id, data)
            return data, 200
        except Exception as e:
            self.state.logs.add(f"[slskd] Error de conexión: {e}")
            return {"error": f"Error de conexión: {e}", "status": "error"}, 200

    def _release_if_terminal(self, search_id: str, data: dict[str, Any]) -> None:
        """Libera el slot de una búsqueda terminada para que entre la siguiente de la cola."""
        status = str(data.get("status") or data.get("state") or "").lower()
        # slskd devuelve estados compuestos ("Completed, TimedOut"): basta con que empiece así.
        if data.get("isComplete") or status in _TERMINAL_SEARCH_STATES or status.startswith("completed"):
            if search_id in self.active_search_ids:
                self.active_search_ids.discard(search_id)
                self.active_search_started.pop(search_id, None)
                with self._search_slot:
                    self._search_slot.notify()

    def user_status(self, username: str) -> str:
        """Return a Soulseek user's presence as Online, Away, Offline or Unknown (cached)."""
        cached = self._user_status_cache.get(username)
        if cached and time.monotonic() - cached[1] < USER_STATUS_TTL_SECONDS:
            return cached[0]
        status = self._fetch_user_status(username)
        self._user_status_cache[username] = (status, time.monotonic())
        return status

    def browse_directory(self, username: str, directory: str) -> tuple[dict[str, Any], int]:
        """Archivos de una carpeta compartida por ``username`` (sin descargar todo su árbol).

        Devuelve los archivos con la misma forma que los resultados de búsqueda
        (``filename`` es la ruta completa remota), listos para descargar.
        """
        try:
            response = requests.post(
                f"{self.url}/api/v0/users/{quote(username, safe='')}/directory",
                headers=self.headers(),
                json={"directory": directory},
                timeout=45,  # el par puede tardar en responder
            )
        except requests.Timeout:
            return {"error": f"{username} no respondió a tiempo."}, 504
        except requests.RequestException as exc:
            return {"error": self.unavailable_message() if not self.reachable() else str(exc)}, 502
        if not response.ok:
            detail = response.text.strip()[:200]
            if response.status_code == 404 or "offline" in detail.lower():
                return {"error": f"{username} está desconectado o no comparte esa carpeta."}, 404
            return {"error": detail or f"slskd respondió {response.status_code}"}, 502
        try:
            payload = response.json()
        except ValueError:
            return {"error": "Respuesta inválida de slskd"}, 502

        directories = payload if isinstance(payload, list) else [payload]
        separator = "\\" if "\\" in directory else "/"
        files = []
        locked = False
        for entry in directories:
            if not isinstance(entry, dict):
                continue
            locked = locked or bool(entry.get("isLocked"))
            folder = str(entry.get("name") or directory).rstrip("\\/")
            for item in entry.get("files") or []:
                name = str(item.get("filename") or item.get("name") or "")
                if not name:
                    continue
                # slskd da solo el nombre del archivo: la descarga necesita la ruta completa.
                full = name if "\\" in name or "/" in name else f"{folder}{separator}{name}"
                files.append({
                    "username": username,
                    "filename": full,
                    "size": item.get("size"),
                    # slskd da kbps; la interfaz espera bps (como en los resultados de búsqueda).
                    "bitrate": (item.get("bitRate") or 0) * 1000 or None,
                    "bitDepth": item.get("bitDepth"),
                    "sampleRate": item.get("sampleRate"),
                    "length": item.get("length"),
                    "extension": item.get("extension"),
                    "isLocked": bool(item.get("isLocked")),
                })
        files.sort(key=lambda f: f["filename"].lower())
        return {"username": username, "directory": directory, "files": files, "locked": locked}, 200

    def _fetch_user_status(self, username: str) -> str:
        try:
            response = requests.get(
                f"{self.url}/api/v0/users/{quote(username, safe='')}/status",
                headers=self.headers(),
                timeout=5,
            )
            if not response.ok:
                return "Unknown"
            data = response.json()
            presence = data.get("presence") if isinstance(data, dict) else None
            normalized = str(presence or "").strip().capitalize()
            return normalized if normalized in {"Online", "Away", "Offline"} else "Unknown"
        except (requests.RequestException, ValueError):
            return "Unknown"

    # ------------------------------------------------------------------
    # Transfers (downloads / previews / cancel)
    # ------------------------------------------------------------------
    @staticmethod
    def classify_transfer_error(response: requests.Response) -> dict[str, str]:
        """Map slskd transfer errors to stable UI states."""
        try:
            payload = response.json()
        except ValueError:
            payload = {}

        message = ""
        if isinstance(payload, dict):
            for key in ("error", "message", "detail", "title"):
                value = payload.get(key)
                if isinstance(value, str) and value.strip():
                    message = value.strip()
                    break
        if not message:
            message = response.text.strip()

        normalized = message.lower()
        if any(phrase in normalized for phrase in (
            "appears to be offline",
            "user is offline",
            "user offline",
            "peer is offline",
            "peer offline",
            "not connected",
        )):
            return {
                "status": "offline",
                "error": "El usuario de Soulseek está desconectado",
            }

        if any(phrase in normalized for phrase in (
            "user not found",
            "unable to connect to user",
            "cannot connect to user",
            "unavailable",
        )):
            return {
                "status": "unavailable",
                "error": "El usuario de Soulseek no está disponible",
            }

        return {
            "status": "error",
            "error": f"slskd {response.status_code}",
        }

    def enqueue_transfer(
        self, username: str, filename: str, size: int, label: str = "download"
    ) -> tuple[dict[str, Any], int]:
        """Enqueue a transfer for ``username``. Returns (json_body, status).

        ``label`` only affects log lines ("download" vs "preview").
        """
        self.state.logs.add(f"[slskd] {label} enqueue user={username} file={filename}")
        try:
            response = requests.post(
                f"{self.url}/api/v0/transfers/downloads/{quote(username, safe='')}",
                headers=self.headers(),
                json=[{"filename": filename, "size": size}],
                timeout=10,
            )
        except Exception as e:
            self.state.logs.add(f"[slskd] {label} enqueue error: {e}")
            return {"error": str(e), "status": "error"}, 200
        self.state.logs.add(f"[slskd] {label} enqueue {response.status_code}: {response.text[:300]}")
        if not response.ok:
            return self.classify_transfer_error(response), response.status_code
        self.transfer_kinds[(username, filename)] = label
        _trim_dict(self.transfer_kinds, 300)
        return {"ok": True}, 200

    def _find_transfer(self, username: str, filename: str) -> dict[str, Any]:
        """Return the current transfer state and progress details."""
        response = requests.get(
            f"{self.url}/api/v0/transfers/downloads/{quote(username, safe='')}",
            headers=self.headers(),
            timeout=10,
        )
        if not response.ok:
            return {"state": "Unknown", "percentComplete": 0}
        data = response.json()
        details: dict[str, Any] = {"state": "Unknown", "percentComplete": 0}
        found = False
        for directory in data.get("directories", []):
            for file_data in directory.get("files", []):
                if file_data.get("filename") == filename or (file_data.get("filename") or "").endswith(filename):
                    for key in _TRANSFER_DETAIL_KEYS:
                        if file_data.get(key) is not None:
                            details[key] = file_data[key]
                    found = True
                    break
            if found:
                break
        return details

    def _refresh_queue_position(self, username: str, transfer: dict[str, Any]) -> None:
        """Pide al otro usuario nuestro puesto en su cola (como mucho cada QUEUE_POSITION_REFRESH_SECONDS)."""
        transfer_id = str(transfer.get("id") or "")
        if not transfer_id:
            return
        now = time.monotonic()
        if now - self._queue_position_checked.get(transfer_id, 0) < QUEUE_POSITION_REFRESH_SECONDS:
            return
        self._queue_position_checked[transfer_id] = now
        try:
            response = requests.get(
                f"{self.url}/api/v0/transfers/downloads/{quote(username, safe='')}/{quote(transfer_id, safe='')}/position",
                headers=self.headers(),
                timeout=5,
            )
            if not response.ok:
                return
            data = response.json()
        except (requests.RequestException, ValueError):
            return
        # slskd devuelve el puesto como número, o la transferencia actualizada.
        place = data.get("placeInQueue") if isinstance(data, dict) else data
        if isinstance(place, int) and place >= 0:
            transfer["placeInQueue"] = place

    def transfer_details(self, username: str, filename: str) -> dict[str, Any]:
        """Estado de una transferencia con lo necesario para explicar esperas y fallos:
        puesto en la cola del otro usuario, motivo del fallo y si el usuario está conectado."""
        transfer = self._find_transfer(username, filename)
        state_text = str(transfer.get("state", "")).lower()
        waiting = any(word in state_text for word in ("queued", "requested", "initializing"))
        if "queued" in state_text and "remotely" in state_text:
            self._refresh_queue_position(username, transfer)
        if waiting or any(word in state_text for word in ("rejected", "timedout", "errored", "failed")):
            transfer["userStatus"] = self.user_status(username)
        if not waiting:
            self._queue_position_checked.pop(str(transfer.get("id") or ""), None)
        return transfer

    def preview_status(self, username: str, filename: str) -> dict[str, Any]:
        transfer = self.transfer_details(username, filename)
        state_text = str(transfer.get("state", "")).lower()
        # Mientras slskd siga en cola o descargando, el archivo aún no existe:
        # evitamos el glob recursivo en cada consulta.
        if any(word in state_text for word in _ACTIVE_TRANSFER_WORDS):
            return transfer
        base = os.path.basename(filename.replace("\\", "/").replace("/", os.sep))
        matches = glob.glob(os.path.join(self.state.previews_dir, "**", glob.escape(base)), recursive=True)
        if matches:
            latest = max(matches, key=os.path.getmtime)
            rel = os.path.relpath(latest, self.state.previews_dir).replace("\\", "/")
            return {**transfer, "state": "Completed", "path": rel, "percentComplete": 100}
        return transfer

    def download_status(
        self,
        username: str,
        filename: str,
        requested_folder: str,
        playlist_name: str,
    ) -> dict[str, Any]:
        transfer = self.transfer_details(username, filename)
        if not _transfer_succeeded(transfer.get("state")):
            return transfer
        with self._finalize_lock:
            return self._finalize_download(username, filename, requested_folder, playlist_name, transfer)

    def _finalize_download(
        self,
        username: str,
        filename: str,
        requested_folder: str,
        playlist_name: str,
        transfer: dict[str, Any],
    ) -> dict[str, Any]:
        download_key = (username, filename)
        done = self.finished_downloads.get(download_key)
        if done and download_key not in self.pending_folders:
            # Ya la movió el vigilante (o una consulta anterior).
            return {"state": "Completed", "path": done["path"], "saved": True, "percentComplete": 100}

        base = os.path.basename(filename.replace("\\", "/").replace("/", os.sep))
        # Buscar en temporales y mover el archivo terminado a la carpeta final.
        matches = glob.glob(os.path.join(self.state.previews_dir, "**", glob.escape(base)), recursive=True)
        if not matches:
            # Ya pudo haber sido movido a la carpeta final.
            matches = glob.glob(os.path.join(self.state.current_downloads_dir, "**", glob.escape(base)), recursive=True)
        if not matches:
            return transfer

        latest = max(matches, key=os.path.getmtime)
        latest_abs = os.path.abspath(latest)
        previews_abs = os.path.abspath(self.state.previews_dir)
        pending_folder = self.pending_folders.get(download_key)
        folder_name = requested_folder or pending_folder or (playlist_name and safe_dirname(playlist_name)) or DEFAULT_DOWNLOAD_FOLDER
        try:
            is_in_previews = os.path.commonpath([latest_abs, previews_abs]) == previews_abs
        except ValueError:
            is_in_previews = False
        if is_in_previews and folder_name:
            target_dir = os.path.join(self.state.current_downloads_dir, safe_folder_path(folder_name))
            self.state.logs.add(f"[library] destino de descarga: {target_dir}")
            os.makedirs(target_dir, exist_ok=True)
            dest = os.path.join(target_dir, base)
            try:
                if os.path.abspath(dest) == latest_abs:
                    pass
                elif os.path.exists(dest):
                    os.remove(latest)
                    self.state.logs.add(f"[slskd] temporal eliminado; ya existía {dest}")
                else:
                    shutil.move(latest, dest)
                    self.state.logs.add(f"[slskd] download moved to {dest}")
                latest = dest
            except Exception as e:
                self.state.logs.add(f"[slskd] download move error: {e}")
                return {"state": "error", "error": str(e), "saved": False}
        metadata = self.pending_metadata.get(download_key, {})
        track_name = str(metadata.get("track_name", "")).strip()
        artists = str(metadata.get("artists", "")).strip()
        track_key = metadata.get("track_key")
        if track_key and track_name and artists and latest:
            try:
                folder = os.path.dirname(latest)
                base = os.path.basename(latest)
                ext = os.path.splitext(base)[1]
                safe_name = safe_dirname(f"{track_name} - {artists}")[:120] or "sin_nombre"
                new_base = f"{safe_name}{ext}"
                if new_base != base:
                    new_path = os.path.join(folder, new_base)
                    n = 1
                    while os.path.exists(new_path):
                        new_base = f"{safe_name} ({n}){ext}"
                        new_path = os.path.join(folder, new_base)
                        n += 1
                    os.rename(latest, new_path)
                    latest = new_path
                    self.state.logs.add(f"[slskd] archivo renombrado: {new_base}")
            except Exception as e:
                self.state.logs.add(f"[slskd] error al renombrar: {e}")

        rel = os.path.relpath(latest, self.state.current_downloads_dir).replace("\\", "/")
        metadata = self.pending_metadata.pop(download_key, {})
        self.finished_downloads[download_key] = {
            "trackName": str(metadata.get("track_name") or ""),
            "artists": str(metadata.get("artists") or ""),
            "path": rel,
        }
        _trim_dict(self.finished_downloads, 200)
        try:
            record_completed_download(
                rel,
                download_id=metadata.get("download_id") or "",
                track_key=metadata.get("track_key") or "",
                track_name=metadata.get("track_name") or "",
                artists=metadata.get("artists") or "",
                cover_url=metadata.get("cover_url") or "",
                playlist_key=metadata.get("playlist_key") or "",
                source={
                    "username": username,
                    "filename": filename,
                    "size": metadata.get("size") or 0,
                    "bitrate": metadata.get("bitrate"),
                    "kind": "download",
                },
            )
        except Exception as exc:
            # El archivo ya está en disco: un fallo al guardarlo en la base no debe romper la descarga.
            self.state.logs.add(f"[library] Error al registrar la descarga: {exc}")
        # Tags completos y portada desde Spotify, en segundo plano (no retrasa la respuesta).
        self.state.metadata.tag_download_async(
            latest,
            rel,
            str(metadata.get("track_key") or ""),
            {
                "track_name": str(metadata.get("track_name") or ""),
                "artists": str(metadata.get("artists") or ""),
                "album": str(metadata.get("album") or ""),
                "cover_url": str(metadata.get("cover_url") or ""),
            },
        )
        self.pending_folders.pop(download_key, None)
        self._pending_since.pop(download_key, None)
        return {"state": "Completed", "path": rel, "saved": True, "percentComplete": 100}

    # ------------------------------------------------------------------
    # Vigilante: mueve las descargas terminadas sin depender de la interfaz
    # ------------------------------------------------------------------
    def watch_download(self, username: str, filename: str) -> None:
        """Registra una descarga para moverla a su carpeta en cuanto termine."""
        self._pending_since[(username, filename)] = time.monotonic()
        with self._watcher_lock:
            if self._watcher and self._watcher.is_alive():
                return
            self._watcher = threading.Thread(target=self._watch_loop, name="slskd-downloads", daemon=True)
            self._watcher.start()

    def _watch_loop(self) -> None:
        while True:
            time.sleep(DOWNLOAD_WATCH_INTERVAL_SECONDS)
            keys = list(self.pending_folders.keys())
            if not keys:
                with self._watcher_lock:
                    if not self.pending_folders:
                        self._watcher = None
                        return
                continue
            for username, filename in keys:
                try:
                    self._watch_one(username, filename)
                except Exception as exc:  # noqa: BLE001 — el hilo no debe morir
                    self.state.logs.add(f"[slskd] vigilante de descargas: {exc}")

    def _watch_one(self, username: str, filename: str) -> None:
        key = (username, filename)
        transfer = self._find_transfer(username, filename)
        state = transfer.get("state")
        if _transfer_succeeded(state):
            playlist_name = self.state.library.playlist_name()
            with self._finalize_lock:
                if key in self.pending_folders:
                    self._finalize_download(username, filename, "", playlist_name, transfer)
            return
        since = self._pending_since.setdefault(key, time.monotonic())
        missing = str(state or "").lower() == "unknown"
        if _transfer_failed(state) or (missing and time.monotonic() - since > DOWNLOAD_MISSING_GRACE_SECONDS):
            # Fallida o cancelada (la interfaz prueba otra fuente): nada que mover.
            self.pending_folders.pop(key, None)
            self.pending_metadata.pop(key, None)
            self._pending_since.pop(key, None)

    def cancel_transfer(self, username: str, filename: str) -> tuple[dict[str, Any], int]:
        try:
            response = requests.get(
                f"{self.url}/api/v0/transfers/downloads/{quote(username, safe='')}",
                headers=self.headers(),
                timeout=10,
            )
            if not response.ok:
                return {"error": f"slskd {response.status_code}"}, response.status_code
            data = response.json()
            transfer_id = None
            for d in data.get("directories", []):
                for f in d.get("files", []):
                    if f.get("filename") == filename or (f.get("filename") or "").endswith(filename):
                        transfer_id = f.get("id")
                        break
                if transfer_id:
                    break
            if not transfer_id:
                return {"ok": True, "cancelled": False}, 200
            cancel_url = f"{self.url}/api/v0/transfers/downloads/{quote(username, safe='')}/{quote(str(transfer_id), safe='')}?remove=true"
            cancel_resp = requests.delete(cancel_url, headers=self.headers(), timeout=10)
            self.state.logs.add(f"[slskd] cancel {username}/{transfer_id}: {cancel_resp.status_code}")
            if not cancel_resp.ok:
                return {"error": f"slskd cancel {cancel_resp.status_code}"}, cancel_resp.status_code
            return {"ok": True, "cancelled": True}, 200
        except Exception as e:
            self.state.logs.add(f"[slskd] cancel error: {e}")
            return {"error": str(e)}, 200

    def active_transfers(self) -> list[dict[str, Any]]:
        """Transferencias de slskd para el panel de descargas: todas las que siguen
        en curso o en cola y las últimas terminadas (bien o mal), con lo necesario
        para explicarlas (canción, tamaño, velocidad, puesto en cola, motivo del fallo)."""
        transfers: list[dict[str, Any]] = []
        finished: list[dict[str, Any]] = []
        try:
            r = requests.get(
                f"{self.url}/api/v0/transfers/downloads",
                headers=self.headers(),
                timeout=10,
            )
            if not r.ok:
                return transfers
            self._last_diagnostics_error = ""
            data = r.json()
            entries = data if isinstance(data, list) else data.get("downloads", [])
            terminal_states = {"completed", "succeeded", "complete", "cancelled", "canceled", "failed", "error"}
            for entry in entries:
                username = entry.get("username")
                for d in entry.get("directories", []):
                    for f in d.get("files", []):
                        state = f.get("state") or "Unknown"
                        state_parts = {part.strip().lower() for part in str(state).split(",")}
                        filename = f.get("filename")
                        key = (username, filename)
                        pending = self.pending_metadata.get(key) or {}
                        done = self.finished_downloads.get(key) or {}
                        item = {
                            "username": username,
                            "filename": filename,
                            "state": state,
                            "percentComplete": f.get("percentComplete", 0),
                            "size": f.get("size") or 0,
                            "bytesTransferred": f.get("bytesTransferred") or 0,
                            "averageSpeed": f.get("averageSpeed") or 0,
                            "placeInQueue": f.get("placeInQueue"),
                            "exception": f.get("exception") or "",
                            "requestedAt": f.get("requestedAt") or f.get("enqueuedAt") or "",
                            "startedAt": f.get("startedAt") or "",
                            "endedAt": f.get("endedAt") or "",
                            "kind": self.transfer_kinds.get(key) or ("download" if pending or done else ""),
                            "trackName": done.get("trackName") or str(pending.get("track_name") or ""),
                            "artists": done.get("artists") or str(pending.get("artists") or ""),
                            "folder": self.pending_folders.get(key) or "",
                            "path": done.get("path") or "",
                        }
                        if state_parts & terminal_states:
                            finished.append(item)
                        else:
                            transfers.append(item)
            # Solo las últimas terminadas: slskd las guarda hasta que se borran.
            finished.sort(key=lambda item: str(item.get("endedAt") or item.get("requestedAt") or ""), reverse=True)
            transfers.extend(finished[:MAX_FINISHED_TRANSFERS])
        except requests.ConnectionError:
            # Recién lanzado, slskd tarda unos segundos en escuchar: no es un error.
            starting = self.process is not None and self.process.poll() is None and time.monotonic() - self._started_at < 45
            if not starting:
                self._log_diagnostics_error(f"slskd no responde en {self.url}: ¿está cerrado?")
        except Exception as e:
            self._log_diagnostics_error(f"error slskd: {e}")
        return transfers

    def _log_diagnostics_error(self, message: str) -> None:
        """El panel consulta cada pocos segundos: el mismo error se anota una sola vez.

        La firma ignora la parte volátil del traceback de requests (la causa
        concreta cambia entre reintentos aunque el fallo sea el mismo).
        """
        signature = message.split(" (Caused by", 1)[0]
        if signature != self._last_diagnostics_error:
            self._last_diagnostics_error = signature
            self.state.logs.add(f"[diagnostics] {message}")
