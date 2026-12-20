"""Entry point for the local Spotify → Soulseek web service.

Run with ``python -m backend.spotify_web``. All routing and service logic
lives in :mod:`backend.app` and the ``backend.routes`` package; this module
only constructs the app and starts the HTTP server.
"""

from __future__ import annotations

import os
import sys
import threading
import time
import webbrowser

import requests

from backend.agent_access import pairing_url, web_url
from backend.app import create_app
from backend.bootstrap import ensure_slskd
from backend.paths import data_dir, is_frozen
from backend.updater import (
    ask_update_dialog,
    check_latest_release,
    cleanup_stale_files,
    cli_check_update,
    cli_self_update,
    console_print,
    launch_update_script,
    PENDING,
    prepare_update,
    show_update_dialog,
    stop_other_instances,
)
from backend.version import APP_VERSION

_CLI_FLAGS = ("--version", "--check-update", "--update")


def _setup_logging() -> None:
    if not is_frozen():
        return
    # Los flags de terminal deben imprimir en la consola real, no en el log.
    if any(flag in sys.argv for flag in _CLI_FLAGS):
        return
    try:
        log_path = data_dir() / "spotify2soulseek.log"
        # Registro acotado: al pasar de 2 MB se guarda como .old y se empieza otro.
        try:
            if log_path.stat().st_size > 2 * 1024 * 1024:
                log_path.replace(log_path.with_suffix(".log.old"))
        except OSError:
            pass
        log_file = open(log_path, "a", encoding="utf-8")
        console = sys.stdout
        log_file.write(
            f"\n{'=' * 60}\n"
            f"  nueva sesión · {time.strftime('%Y-%m-%d %H:%M:%S')} · v{APP_VERSION}\n"
            f"{'=' * 60}\n"
        )

        class _TeeStream:
            """Escribe a la vez en la consola y en el archivo de log."""

            def write(self, msg):
                for stream in (console, log_file):
                    try:
                        stream.write(msg)
                        stream.flush()
                    except Exception:
                        pass

            def flush(self):
                for stream in (console, log_file):
                    try:
                        stream.flush()
                    except Exception:
                        pass

        sys.stdout = _TeeStream()
        sys.stderr = sys.stdout
        _configure_frozen_loggers()
    except Exception:
        pass


def _configure_frozen_loggers() -> None:
    """Exe sin consola: werkzeug crea su handler con el sys.stderr del momento y,
    si era None, cada petición deja un «Logging error» en el registro. Se le da un
    handler propio hacia el registro y solo avisos: la web consulta la API varias
    veces por segundo y cada acceso sería una línea."""
    import logging

    handler = logging.StreamHandler(sys.stderr)
    handler.setFormatter(logging.Formatter("[%(name)s] %(message)s"))
    for name in ("werkzeug", "flask.app"):
        logger = logging.getLogger(name)
        logger.handlers[:] = [handler]
        logger.setLevel(logging.WARNING)
        logger.propagate = False


_setup_logging()

# Re-exported for backwards compatibility with existing imports/tests.
from backend.fs_utils import safe_dirname as _safe_dirname  # noqa: F401

app, state = create_app()


def _check_updates_background() -> None:
    """Consulta GitHub en segundo plano y, si hay nueva versión, ofrece instalarla.

    En el exe empaquetado muestra una ventana de Windows (Sí/No). Si el
    usuario la rechaza, la versión queda registrada como ignorada y no se
    vuelve a preguntar por ella. La respuesta afirmativa descarga el exe,
    lo intercambia y reinicia la aplicación.
    """

    def _run() -> None:
        info = check_latest_release(timeout=8)
        if not info or not info["update_available"]:
            return
        console_print(
            f"[update] Nueva versión disponible: v{info['latest']} "
            f"(actual: v{info['current']}). "
            f"Ejecuta 'spotify2soulseek.exe --update' para instalarla."
        )
        if not is_frozen():
            return
        if state.config_store.get().get("skipped_update_version") == info["latest"]:
            return
        if not ask_update_dialog(info):
            state.config_store.update({"skipped_update_version": info["latest"]})
            return
        script = prepare_update(info)
        if script is None:
            show_update_dialog(
                "spotify2soulseek — Error de actualización",
                "No se pudo instalar la nueva versión. "
                "Inténtalo de nuevo con 'spotify2soulseek.exe --update'.",
                error=True,
            )
            return
        try:
            state.slskd.stop()
        except Exception:
            pass
        stop_other_instances("spotify2soulseek.exe")
        launch_update_script(script)
        os._exit(0)  # el script espera a que este proceso termine para copiar

    threading.Thread(target=_run, daemon=True).start()


# Chequeo periódico cada 5 minutos para notificar actualizaciones disponibles
def _periodic_update_check() -> None:
    """Revisa cada 5 minutos si hay actualizaciones y notifica al usuario."""
    if not is_frozen():
        return  # en desarrollo no se descargan ni instalan actualizaciones

    def _run() -> None:
        while True:
            time.sleep(300)  # 5 minutos
            try:
                info = check_latest_release(timeout=8)
                if not info or not info["update_available"]:
                    continue
                # No notificar si ya hay una descarga en curso o lista
                if PENDING.is_ready():
                    continue
                # Iniciar descarga en segundo plano
                if PENDING.start(info):
                    console_print(f"[update] v{info['latest']} descargándose en segundo plano...")
                    # Notificar al usuario vía consola (podría expandirse a notificación de escritorio)
                    show_update_dialog(
                        "spotify2soulseek — Actualización disponible",
                        f"La versión v{info['latest']} está disponible. Se descargará en segundo plano y se instalará al cerrar el programa. Ve al menú ⏻ para más opciones.",
                        error=False,
                    )
            except Exception as exc:
                console_print(f"[update] Error en chequeo periódico: {exc}")

    threading.Thread(target=_run, daemon=True).start()


def _print_welcome(url: str) -> None:
    bar = "=" * 58
    print()
    print(bar)
    print(f"   spotify2soulseek  ·  v{APP_VERSION}")
    print("   Tus playlists de Spotify, descargadas desde Soulseek")
    print(bar)
    print()
    if is_frozen():
        print("   La interfaz se abre en su propia ventana; cerrarla cierra el programa.")
        print(f"   También desde el navegador: {web_url()}")
    else:
        print(f"   Servidor de desarrollo:  {url}")
        print("   · Ctrl+C para detenerlo.")
    print("   · Comandos:  --version · --check-update · --update")
    print()


def _open_browser_delayed(url: str, delay: float = 2.0) -> None:
    """Open the browser after a short delay (lets Flask start listening)."""

    def _open() -> None:
        import time

        time.sleep(delay)
        try:
            webbrowser.open(url)
        except Exception:
            pass

    threading.Thread(target=_open, daemon=True).start()


def _attach_parent_console() -> None:
    """El exe no tiene consola propia: los flags de terminal (--version,
    --update...) escriben en la consola desde la que se lanzó."""
    if os.name != "nt" or not is_frozen() or sys.stdout is not None:
        return
    try:
        import ctypes

        if ctypes.windll.kernel32.AttachConsole(-1):  # ATTACH_PARENT_PROCESS
            sys.stdout = sys.stderr = open("CONOUT$", "w", encoding="utf-8")  # noqa: SIM115
    except OSError:
        pass


def _start_slskd() -> None:
    """Prepara y arranca slskd. La primera vez lo descarga (~45 MB), así que
    corre en segundo plano: la web abre al instante y muestra su estado."""
    print("[startup] Comprobando slskd (el motor de Soulseek)...")
    slskd_path = ensure_slskd(state.config_store)
    if slskd_path:
        print(f"[startup] slskd listo: {slskd_path}")
    else:
        print("[startup] slskd no disponible ahora mismo; podrás configurarlo desde la interfaz.")
        return
    try:
        state.slskd.start_from_config()
    except Exception as exc:
        print(f"[startup] slskd no pudo iniciarse: {exc}")


def _wait_until_listening(url: str) -> None:
    for _ in range(80):
        try:
            requests.get(f"{url}/api/agent/ping", timeout=0.25)
            return
        except requests.RequestException:
            time.sleep(0.25)


def _run_desktop(host: str, port: int, url: str) -> None:
    """Programa de escritorio: servidor local + ventana propia con la interfaz.

    Cerrar la ventana cierra el programa (y slskd). Con --background (inicio
    con Windows) la ventana arranca minimizada en la barra de tareas.
    """
    import requests as http

    from backend import desktop

    desktop.hide_child_consoles()
    if "--after-restart" in sys.argv:
        # Reinicio pedido desde la interfaz: la instancia anterior tarda un momento en cerrar.
        for _ in range(80):
            if not desktop.running_instance(url):
                break
            time.sleep(0.25)

    # dev.ps1 -Window: la ventana carga Vite (hot reload) en vez del build servido por Flask.
    window_url = "" if is_frozen() else os.getenv("SOULSEEK_WINDOW_URL", "")
    server_mode = desktop.app_mode() == "server" and not window_url
    if desktop.running_instance(url):
        if server_mode:
            # Solo servidor: abrirlo de nuevo abre la web (salvo si la web lo pidió).
            if not desktop.launched_quietly():
                webbrowser.open(pairing_url(state, url))
            return
        print("[startup] Ya hay una ventana abierta: se trae al frente.")
        try:
            http.post(f"{url}/api/app/focus", timeout=3)
        except http.RequestException:
            webbrowser.open(url)
        return
    if is_frozen():  # desde el código (SOULSEEK_WINDOW=1) no se toca el registro
        for register in (desktop.register_url_protocol, desktop.refresh_autostart_path):
            try:
                register()
            except OSError as exc:
                print(f"[startup] No se pudo actualizar el registro de Windows: {exc}")

    cleanup_stale_files()
    if "--no-update-check" not in sys.argv and os.getenv("SOULSEEK_NO_UPDATE_CHECK") != "1":
        _check_updates_background()
        _periodic_update_check()
    _print_welcome(url)

    server = threading.Thread(
        target=lambda: app.run(debug=False, use_reloader=False, host=host, port=port),
        daemon=True,
    )
    server.start()
    _wait_until_listening(url)
    threading.Thread(target=_start_slskd, daemon=True).start()

    if server_mode:
        # Sin ventana: la interfaz es la web (/app), emparejada con este servidor.
        # Se cierra desde la web: menú ⏻ → Cerrar programa.
        if not desktop.launched_quietly():
            webbrowser.open(pairing_url(state, url))
            print(f"[startup] Modo servidor. Web abierta en {web_url()}")
        threading.Event().wait()

    if window_url:
        _wait_until_listening(window_url)  # Vite puede tardar algo más en arrancar
    opened = desktop.run_window(
        window_url or url,
        "Spotify → Soulseek",
        data_dir() / "webview",
        minimized=desktop.BACKGROUND_FLAG in sys.argv,
    )
    if not opened:
        # Sin WebView2: la interfaz se abre en el navegador y el programa sigue
        # hasta que se cierre desde su menú (⏻ → Cerrar programa).
        print(f"[startup] Abriendo la interfaz en el navegador: {window_url or url}")
        webbrowser.open(window_url or url)
        threading.Event().wait()

    print("[salida] Ventana cerrada: cerrando spotify2soulseek...")
    # Si hay una actualización pendiente lista, instalarla al cerrar.
    if PENDING.is_ready():
        print(f"[salida] Instalando actualización v{PENDING.version} al cerrar...")
        if PENDING.install(relaunch_app=False):
            print(f"[salida] Actualización v{PENDING.version} iniciada.")
    try:
        state.slskd.stop()
    finally:
        os._exit(0)


def main() -> None:
    if any(flag in sys.argv for flag in _CLI_FLAGS):
        _attach_parent_console()
    if "--version" in sys.argv:
        console_print(APP_VERSION)
        sys.exit(0)
    if "--check-update" in sys.argv:
        sys.exit(cli_check_update())
    if "--update" in sys.argv:
        sys.exit(cli_self_update())

    frozen = is_frozen()
    # El modo dev (reloader/debugger) no tiene sentido dentro del exe empaquetado;
    # se ignora aunque SOULSEEK_DEV quedara en el entorno de la terminal.
    dev_mode = os.getenv("SOULSEEK_DEV") == "1" and not frozen
    host = os.getenv("SOULSEEK_HOST", "127.0.0.1")
    port = int(os.getenv("SOULSEEK_PORT", "5000"))
    url = f"http://{host}:{port}"

    if frozen or os.getenv("SOULSEEK_WINDOW") == "1":
        _run_desktop(host, port, url)
        return

    # Desde fuente (dev.ps1 / python -m backend.spotify_web).
    cleanup_stale_files()
    if "--no-update-check" not in sys.argv and os.getenv("SOULSEEK_NO_UPDATE_CHECK") != "1":
        _check_updates_background()
    if not dev_mode:
        _print_welcome(url)
    _start_slskd()
    if os.getenv("SOULSEEK_NO_BROWSER") == "1":
        print(f"[startup] API lista en {url} (el navegador lo abre el servidor de Vite)")
    elif not dev_mode:
        print(f"[startup] Abriendo navegador en {url} ...")
        _open_browser_delayed(url)
    if dev_mode:
        print(f"[startup] Modo desarrollo: abre {url} manualmente")

    try:
        app.run(debug=dev_mode, use_reloader=dev_mode, host=host, port=port)
    except KeyboardInterrupt:
        print("[salida] Cerrando spotify2soulseek...")


if __name__ == "__main__":
    main()
