"""Integración con el escritorio de Windows para el exe (sin consola).

- Ventana propia (WebView2, el motor de Edge que trae Windows) con la interfaz:
  aparece en la barra de tareas y cerrarla cierra el programa.
- Inicio con Windows: valor en HKCU/.../Run (el mismo que crea el instalador);
  arranca con la ventana minimizada.
- Instancia única: si ya hay una abierta, se trae su ventana al frente.
- Los procesos hijos (slskd, yt-dlp, ffmpeg) no abren ventanas de consola.
"""

from __future__ import annotations

import os
import subprocess
import sys
import threading
import webbrowser
from pathlib import Path

import requests

APP_NAME = "spotify2soulseek"
RUN_KEY = r"Software\Microsoft\Windows\CurrentVersion\Run"
BACKGROUND_FLAG = "--background"
# La web abre la app con spotify2soulseek://open (protocolo registrado en Windows).
PROTOCOL = "spotify2soulseek"
FROM_WEB_FLAG = "--from-web"

# Dos formas de usar el programa (mismo exe):
# - "window": ventana propia con la interfaz (por defecto).
# - "server": solo el servidor; la interfaz se usa desde el navegador (web /app).
# El ZIP «solo servidor» trae mode.txt con "server"; se cambia en Configuración.
MODES = ("window", "server")
MODE_FILE = "mode.txt"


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


# --- enlaces de Spotify en Edge -----------------------------------------------

# Hosts de los enlaces «Abrir en Spotify» y del login de Spotify (también el del embed).
_SPOTIFY_LINK_HOSTS = ("open.spotify.com", "spotify.link", "accounts.spotify.com")


def _is_spotify_link(url: str) -> bool:
    from urllib.parse import urlparse

    host = (urlparse(str(url)).hostname or "").lower()
    return any(host == h or host.endswith("." + h) for h in _SPOTIFY_LINK_HOSTS)


def open_spotify_links_in_edge() -> None:
    """Los enlaces de Spotify se abren en Microsoft Edge; el resto, en el navegador
    predeterminado. La ventana (pywebview) abre los enlaces externos con
    webbrowser.open, así que se intercepta ahí."""
    if os.name != "nt" or getattr(webbrowser.open, "_s2s_patched", False):
        return
    original_open = webbrowser.open

    def patched_open(url, new=0, autoraise=True):
        if _is_spotify_link(url):
            try:
                os.startfile(f"microsoft-edge:{url}")  # type: ignore[attr-defined]
                return True
            except OSError:
                pass  # sin Edge: navegador predeterminado
        return original_open(url, new, autoraise)

    patched_open._s2s_patched = True  # type: ignore[attr-defined]
    webbrowser.open = patched_open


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


# --- modo del programa -----------------------------------------------------------

def _mode_path() -> Path:
    from backend.paths import exe_dir

    return exe_dir() / MODE_FILE


def app_mode() -> str:
    """Modo actual: SOULSEEK_MODE, o mode.txt junto al exe, o "window"."""
    forced = os.getenv("SOULSEEK_MODE", "").strip().lower()
    if forced in MODES:
        return forced
    try:
        value = _mode_path().read_text(encoding="utf-8").strip().lower()
    except OSError:
        return "window"
    return value if value in MODES else "window"


def set_app_mode(mode: str) -> None:
    if mode not in MODES:
        raise ValueError(f"Modo desconocido: {mode}")
    path = _mode_path()
    if mode == "window":
        path.unlink(missing_ok=True)  # sin archivo = modo por defecto
    else:
        path.write_text(mode, encoding="utf-8")


# --- ventana del programa -------------------------------------------------------

_window = None
# Tras el login, Spotify redirige a open.spotify.com: ahí la sesión ya está guardada.
_SPOTIFY_LOGIN_URL = "https://accounts.spotify.com/login?continue=https%3A%2F%2Fopen.spotify.com%2F"


class _WindowApi:
    """Funciones de la ventana expuestas a la interfaz (window.pywebview.api)."""

    def toggle_fullscreen(self) -> None:
        window = _window
        if window is not None:
            window.toggle_fullscreen()

    def open_spotify_login(self) -> bool:
        """Login de Spotify en una ventana de la app (no en el navegador del sistema).

        Comparte cookies con la ventana principal (mismo perfil de WebView2), así los
        embeds pasan de la vista previa de 30 s a la canción entera. Bloquea hasta que
        el login llega a open.spotify.com (se cierra sola) o el usuario cierra la ventana;
        devuelve True si se completó."""
        import webview

        login = webview.create_window(
            "Iniciar sesión en Spotify",
            _SPOTIFY_LOGIN_URL,
            width=520,
            height=760,
            background_color="#121212",
        )
        closed = threading.Event()
        login.events.closed += closed.set
        while not closed.wait(0.5):
            try:
                url = login.get_current_url() or ""
            except Exception:  # noqa: BLE001 - la ventana puede estar cerrándose
                continue
            if url.startswith("https://open.spotify.com"):
                login.destroy()
                return True
        return False


def run_window(url: str, title: str, storage_dir: Path, minimized: bool = False) -> bool:
    """Abre la interfaz en una ventana propia y bloquea hasta que se cierra.

    Devuelve False si no se pudo crear (sin WebView2 o sin pywebview): el
    llamador abre entonces el navegador como alternativa.
    """
    global _window
    try:
        import webview
    except ImportError as exc:
        print(f"[ventana] pywebview no disponible: {exc}")
        return False
    webview.settings["ALLOW_DOWNLOADS"] = True  # exportar CSV, descargar archivos
    webview.settings["OPEN_EXTERNAL_LINKS_IN_BROWSER"] = True  # GitHub, Spotify...
    open_spotify_links_in_edge()
    try:
        _window = webview.create_window(
            title,
            url,
            width=1440,
            height=920,
            min_size=(980, 640),
            background_color="#111214",
            minimized=minimized,
            text_select=True,
            js_api=_WindowApi(),  # F11 → pantalla completa (ver main.jsx)
        )
        storage_dir.mkdir(parents=True, exist_ok=True)
        # private_mode=False + storage_path: se conservan preferencias (localStorage).
        webview.start(gui="edgechromium", private_mode=False, storage_path=str(storage_dir))
        return True
    except Exception as exc:  # noqa: BLE001 - cualquier fallo de WebView2 cae al navegador
        print(f"[ventana] No se pudo abrir la ventana: {exc}")
        return False
    finally:
        _window = None


def focus_window() -> bool:
    """Trae la ventana al frente (otra instancia o la web pidieron abrir el programa)."""
    window = _window
    if window is None:
        return False
    try:
        window.restore()
        window.show()
        window.on_top = True  # truco habitual para ganar el foco en Windows
        window.on_top = False
        return True
    except Exception:  # noqa: BLE001
        return False


def pick_folder(initial: str = "") -> str | None:
    """Abre el diálogo nativo «Seleccionar carpeta» y devuelve la ruta elegida
    (None si se cancela). Con la ventana abierta usa la de pywebview; en modo
    servidor (interfaz en el navegador) usa el diálogo de Windows vía PowerShell."""
    start = initial if initial and os.path.isdir(initial) else ""
    window = _window
    if window is not None:
        import webview

        result = window.create_file_dialog(webview.FOLDER_DIALOG, directory=start)
        if not result:
            return None
        return str(result[0] if isinstance(result, (list, tuple)) else result)
    if os.name != "nt":
        raise RuntimeError("El selector de carpetas solo está disponible en Windows")
    script = (
        "Add-Type -AssemblyName System.Windows.Forms;"
        "$owner = New-Object System.Windows.Forms.Form -Property @{TopMost=$true};"
        "$d = New-Object System.Windows.Forms.FolderBrowserDialog;"
        "$d.Description = 'Elige la carpeta de la biblioteca';"
        "$d.ShowNewFolderButton = $true;"
        "if ($env:S2S_PICK_START) { $d.SelectedPath = $env:S2S_PICK_START };"
        "if ($d.ShowDialog($owner) -eq 'OK') { [Console]::OutputEncoding = [Text.Encoding]::UTF8; $d.SelectedPath }"
    )
    env = {**os.environ, "S2S_PICK_START": start}
    completed = subprocess.run(
        ["powershell", "-NoProfile", "-STA", "-Command", script],
        capture_output=True,
        env=env,
        timeout=600,
    )
    path = completed.stdout.decode("utf-8", errors="replace").strip()
    return path or None


def open_in_browser(url: str) -> None:
    threading.Thread(target=webbrowser.open, args=(url,), daemon=True).start()
