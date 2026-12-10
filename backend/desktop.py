"""Integración con el escritorio de Windows para el exe (sin consola).

- Ícono en la bandeja con: abrir la app, iniciar con Windows, ver logs, salir.
- Inicio con Windows: valor en HKCU\\...\\Run (el mismo que crea el instalador).
- Instancia única: si ya hay una corriendo, se abre la web y se sale.
- Los procesos hijos (slskd, yt-dlp, ffmpeg) no abren ventanas de consola.
"""

from __future__ import annotations

import os
import subprocess
import sys
import threading
import webbrowser
from collections.abc import Callable
from pathlib import Path

import requests

APP_NAME = "spotify2soulseek"
RUN_KEY = r"Software\Microsoft\Windows\CurrentVersion\Run"
BACKGROUND_FLAG = "--background"
# La web abre la app con spotify2soulseek://open (protocolo registrado en Windows).
PROTOCOL = "spotify2soulseek"
FROM_WEB_FLAG = "--from-web"


# --- procesos hijos sin ventana ------------------------------------------------

def hide_child_consoles() -> None:
    """Sin consola propia, cada programa de consola que lanzamos abriría una
    ventana negra. Se aplica CREATE_NO_WINDOW por defecto a todo Popen."""
    if os.name != "nt":
        return
    create_no_window = 0x08000000
    original_init = subprocess.Popen.__init__
    if getattr(original_init, "_s2s_patched", False):
        return

    def patched_init(self, *args, **kwargs):
        if not kwargs.get("creationflags"):
            kwargs["creationflags"] = create_no_window
        original_init(self, *args, **kwargs)

    patched_init._s2s_patched = True  # type: ignore[attr-defined]
    subprocess.Popen.__init__ = patched_init  # type: ignore[method-assign]


# --- inicio con Windows -------------------------------------------------------

def _autostart_command() -> str:
    return f'"{sys.executable}" {BACKGROUND_FLAG}'


def autostart_enabled() -> bool:
    if os.name != "nt":
        return False
    import winreg

    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, RUN_KEY) as key:
            value, _ = winreg.QueryValueEx(key, APP_NAME)
            return bool(value)
    except OSError:
        return False


def set_autostart(enabled: bool) -> None:
    if os.name != "nt":
        return
    import winreg

    with winreg.OpenKey(winreg.HKEY_CURRENT_USER, RUN_KEY, 0, winreg.KEY_SET_VALUE) as key:
        if enabled:
            winreg.SetValueEx(key, APP_NAME, 0, winreg.REG_SZ, _autostart_command())
        else:
            try:
                winreg.DeleteValue(key, APP_NAME)
            except FileNotFoundError:
                pass


# --- abrir desde la web (protocolo spotify2soulseek://) ------------------------

def _protocol_command() -> str:
    return f'"{sys.executable}" {FROM_WEB_FLAG} "%1"'


def register_url_protocol() -> None:
    """Registra spotify2soulseek:// para el usuario actual (sin administrador).

    Se llama en cada arranque: si la carpeta se movió (p. ej. el ZIP se
    descomprimió en otro sitio), el registro apunta siempre al exe actual.
    """
    if os.name != "nt":
        return
    import winreg

    base = rf"Software\Classes\{PROTOCOL}"
    values = {
        base: {"": f"URL:{APP_NAME}", "URL Protocol": ""},
        rf"{base}\DefaultIcon": {"": f'"{sys.executable}",0'},
        rf"{base}\shell\open\command": {"": _protocol_command()},
    }
    for subkey, entries in values.items():
        with winreg.CreateKey(winreg.HKEY_CURRENT_USER, subkey) as key:
            for name, value in entries.items():
                winreg.SetValueEx(key, name, 0, winreg.REG_SZ, value)


def refresh_autostart_path() -> None:
    """Si el inicio con Windows está activo, que apunte al exe actual."""
    if autostart_enabled():
        set_autostart(True)


def launched_quietly() -> bool:
    """Arranque sin abrir el navegador: con Windows o desde la web (que ya está abierta)."""
    return BACKGROUND_FLAG in sys.argv or FROM_WEB_FLAG in sys.argv or any(
        arg.lower().startswith(f"{PROTOCOL}:") for arg in sys.argv[1:]
    )


# --- instancia única -----------------------------------------------------------

def running_instance(local_url: str) -> bool:
    """¿Ya hay un spotify2soulseek escuchando en este puerto?"""
    try:
        response = requests.get(f"{local_url}/api/agent/ping", timeout=1.5)
        return response.ok and response.json().get("app") == APP_NAME
    except (requests.RequestException, ValueError):
        return False


# --- bandeja del sistema -------------------------------------------------------

def open_path(path: Path) -> None:
    if os.name == "nt" and path.exists():
        os.startfile(str(path))  # abre el log con la app por defecto


def run_tray(open_app: Callable[[], None], log_path: Path, on_quit: Callable[[], None]) -> None:
    """Bloquea el hilo principal con el ícono de la bandeja hasta «Salir»."""
    import pystray

    from backend.app_icon import draw_icon
    from backend.version import APP_VERSION

    def toggle_autostart(icon, _item):
        try:
            set_autostart(not autostart_enabled())
        except OSError as exc:
            print(f"[tray] No se pudo cambiar el inicio con Windows: {exc}")
        icon.update_menu()

    def quit_app(icon, _item):
        icon.visible = False
        icon.stop()

    menu = pystray.Menu(
        pystray.MenuItem("Abrir spotify2soulseek", lambda *_: open_app(), default=True),
        pystray.MenuItem("Iniciar con Windows", toggle_autostart, checked=lambda _item: autostart_enabled()),
        pystray.MenuItem("Ver registro", lambda *_: open_path(log_path)),
        pystray.Menu.SEPARATOR,
        pystray.MenuItem("Salir", quit_app),
    )
    icon = pystray.Icon(APP_NAME, draw_icon(64), f"spotify2soulseek v{APP_VERSION}", menu)
    try:
        icon.run()
    finally:
        on_quit()


def open_in_browser(url: str) -> None:
    threading.Thread(target=webbrowser.open, args=(url,), daemon=True).start()
