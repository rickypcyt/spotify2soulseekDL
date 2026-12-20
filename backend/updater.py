"""Self-update against GitHub releases.

The app queries the latest release of the repository, compares it against
``APP_VERSION`` and, when a newer build exists, downloads the release zip
(the whole ``spotify2soulseek`` folder: exe + ``_internal``).

Windows note: the running exe and its DLLs are locked while the app runs, so
the files cannot be replaced from inside. The update is extracted next to the
app and a small ``.cmd`` script waits for this process to exit, copies the new
files over the old ones (``robocopy /E``: user data such as ``data/``, slskd,
yt-dlp or deno is never deleted), optionally relaunches the app and removes itself.

From the interface the update is downloaded in the background (``PENDING``)
while the app keeps working, and installed when the program is closed (or right
away if the user chooses "Reiniciar para actualizar").
"""

from __future__ import annotations

import os
import re
import shutil
import subprocess
import sys
import threading
import time
import zipfile
from pathlib import Path
from typing import Callable

import requests

from backend.paths import exe_dir, is_frozen
from backend.version import APP_VERSION

GITHUB_REPO = "rickypcyt/spotify2soulseekDL"
LATEST_RELEASE_URL = f"https://api.github.com/repos/{GITHUB_REPO}/releases/latest"
EXE_ASSET_NAME = "spotify2soulseek.exe"
ZIP_ASSET_NAME = "spotify2soulseek-windows.zip"
_UPDATE_SUFFIXES = (".old", ".new")
_UPDATE_DIR = "_update_new"
_UPDATE_ZIP = "_update.zip"
_UPDATE_SCRIPT = "_update.cmd"
_UPDATE_VERSION = "_update_version.txt"  # versión que hay en _UPDATE_DIR
_UPDATE_FAILED = "_update_failed.txt"  # lo escribe el script si la copia falla
_UPDATE_LOG = "_update.log"


def console_print(msg: str) -> None:
    """Write to the real console even when stdout is redirected to the log file."""
    stream = getattr(sys, "__stdout__", None) or sys.stdout
    try:
        stream.write(msg + "\n")
        stream.flush()
    except Exception:
        pass


def parse_version(tag: str) -> tuple[int, ...]:
    """``"v1.2.3"`` -> ``(1, 2, 3)``. Non-numeric suffixes are ignored."""
    m = re.match(r"^v?(\d+(?:\.\d+)*)", tag.strip())
    if not m:
        return (0,)
    return tuple(int(p) for p in m.group(1).split("."))


def is_newer(latest: str, current: str) -> bool:
    """True if ``latest`` is a strictly higher version than ``current``."""
    a, b = parse_version(latest), parse_version(current)
    size = max(len(a), len(b))
    a += (0,) * (size - len(a))
    b += (0,) * (size - len(b))
    return a > b


def check_latest_release(timeout: float = 10.0) -> dict | None:
    """Return info about the newest GitHub release, or ``None`` if unreachable
    or no release has been published yet.

    Keys: ``current``, ``latest``, ``update_available``, ``download_url``,
    ``release_url``.
    """
    try:
        resp = requests.get(
            LATEST_RELEASE_URL,
            timeout=timeout,
            headers={
                "Accept": "application/vnd.github+json",
                "User-Agent": f"spotify2soulseek/{APP_VERSION}",
            },
        )
        if resp.status_code == 404:
            return None
        resp.raise_for_status()
        data = resp.json()
    except Exception:
        return None

    tag = data.get("tag_name", "")
    download_url = ""
    for asset in data.get("assets", []):
        if asset.get("name") == ZIP_ASSET_NAME:
            download_url = asset.get("browser_download_url", "")
            break
    return {
        "current": APP_VERSION,
        "latest": tag[1:] if tag.startswith("v") else tag,
        "update_available": is_newer(tag, APP_VERSION),
        "download_url": download_url,
        "release_url": data.get("html_url", ""),
    }


def download_exe(
    url: str,
    dest: Path,
    prefix: str = "[update] ",
    progress: Callable[[int], None] | None = None,
) -> bool:
    """Stream-download ``url`` to ``dest`` with console progress.

    ``progress`` recibe el porcentaje (0-100) cada vez que cambia.
    """
    try:
        resp = requests.get(
            url,
            stream=True,
            timeout=600,
            headers={"User-Agent": f"spotify2soulseek/{APP_VERSION}"},
        )
        resp.raise_for_status()
        total = int(resp.headers.get("content-length", 0))
        downloaded = 0
        last_percent = -1
        with open(dest, "wb") as fh:
            for chunk in resp.iter_content(chunk_size=65536):
                if not chunk:
                    continue
                fh.write(chunk)
                downloaded += len(chunk)
                if total:
                    percent = downloaded * 100 // total
                    if percent == last_percent:
                        continue
                    last_percent = percent
                    console_print(f"\r{prefix}Descargando... {percent}%")
                    if progress:
                        progress(percent)
                else:
                    console_print(f"\r{prefix}Descargando... {downloaded // 1024} KB")
        console_print("")
        if total and downloaded != total:
            raise OSError(f"descarga incompleta ({downloaded} de {total} bytes)")
        return True
    except Exception as exc:
        console_print(f"{prefix}Error descargando actualización: {exc}")
        try:
            dest.unlink()
        except OSError:
            pass
        return False


def target_exe_path() -> Path:
    """Path of the exe to replace.

    Frozen: the running executable itself.
    Dev: ``dist/spotify2soulseek.exe`` under the repo root, so ``--update``
    also refreshes the build produced by ``start.ps1``.
    """
    if is_frozen():
        return Path(sys.executable).resolve()
    return exe_dir() / "dist" / "spotify2soulseek" / EXE_ASSET_NAME


def cleanup_stale_files() -> None:
    """Delete leftover ``.old``/``.new`` files from previous updates.

    Called at startup; the previous process has already exited, so its
    renamed exe can be removed now.
    """
    target = target_exe_path()
    for suffix in _UPDATE_SUFFIXES:
        try:
            stale = target.with_name(target.name + suffix)
            if stale.is_file():
                stale.unlink()
        except OSError:
            pass
    # Restos de una actualización interrumpida.
    folder = target.parent
    try:
        # El script de una actualización «al cerrar» puede seguir copiando si el
        # usuario reabre el programa enseguida: no borrarle los archivos.
        if time.time() - (folder / _UPDATE_SCRIPT).stat().st_mtime < 120:
            return
    except OSError:
        pass
    if PENDING.restore(folder):
        return  # actualización descargada sin instalar: se ofrece desde el menú
    for name in (_UPDATE_ZIP, _UPDATE_SCRIPT, _UPDATE_VERSION, _UPDATE_FAILED):
        try:
            (folder / name).unlink(missing_ok=True)
        except OSError:
            pass
    shutil.rmtree(folder / _UPDATE_DIR, ignore_errors=True)


def swap_running_exe(new_exe: Path) -> Path | None:
    """Replace the running exe with ``new_exe`` via rename. Frozen mode only.

    Returns the path of the renamed previous exe (``<name>.old``), or ``None``
    on failure. The caller is expected to stop other instances, relaunch the
    new exe and exit right after.
    """
    if not is_frozen():
        return None
    running = Path(sys.executable).resolve()
    backup = running.with_name(running.name + ".old")
    try:
        if backup.exists():
            backup.unlink()
    except OSError:
        pass
    try:
        os.replace(running, backup)
        os.replace(new_exe, running)
    except OSError as exc:
        console_print(f"[update] No se pudo reemplazar el ejecutable: {exc}")
        # Best-effort rollback so the old exe keeps working.
        if not running.exists() and backup.exists():
            try:
                os.replace(backup, running)
            except OSError:
                pass
        return None
    return backup


def _image_path(pid: int) -> str:
    """Ruta completa del ejecutable de un proceso ('' si no se puede leer)."""
    import ctypes
    from ctypes import wintypes

    kernel32 = ctypes.windll.kernel32
    handle = kernel32.OpenProcess(0x1000, False, pid)  # PROCESS_QUERY_LIMITED_INFORMATION
    if not handle:
        return ""
    try:
        size = wintypes.DWORD(32768)
        buffer = ctypes.create_unicode_buffer(size.value)
        if kernel32.QueryFullProcessImageNameW(handle, 0, buffer, ctypes.byref(size)):
            return buffer.value
        return ""
    finally:
        kernel32.CloseHandle(handle)


def stop_other_instances(image_name: str, exe_path: Path | None = None) -> None:
    """Cierra las demás instancias de ESTA instalación (misma ruta de exe).

    Antes se cerraba todo proceso con ese nombre: una copia de prueba o un
    segundo ZIP descomprimido en otra carpeta mataba también la app principal.
    """
    if os.name != "nt":
        return
    target = os.path.normcase(str(exe_path or target_exe_path()))
    try:
        listing = subprocess.run(
            ["tasklist", "/FI", f"IMAGENAME eq {image_name}", "/FO", "CSV", "/NH"],
            capture_output=True,
            text=True,
            check=False,
            timeout=15,
        ).stdout
    except (OSError, subprocess.TimeoutExpired):
        return
    for line in listing.splitlines():
        parts = [part.strip('"') for part in line.split('","')]
        if len(parts) < 2 or not parts[1].isdigit():
            continue
        pid = int(parts[1])
        if pid == os.getpid() or os.path.normcase(_image_path(pid)) != target:
            continue
        subprocess.run(["taskkill", "/F", "/PID", str(pid)], capture_output=True, check=False, timeout=15)


def relaunch(exe_path: Path, *args: str) -> None:
    """Start a detached new instance of the app (``args`` se pasan al exe)."""
    creationflags = (
        getattr(subprocess, "DETACHED_PROCESS", 0)
        | getattr(subprocess, "CREATE_NO_WINDOW", 0)
    )
    subprocess.Popen(
        [str(exe_path), *args],
        cwd=str(exe_path.parent),
        creationflags=creationflags,
        close_fds=True,
    )


def _message_box(text: str, title: str, flags: int) -> int:
    import ctypes

    MB_SETFOREGROUND = 0x10000  # la app abre un navegador; que el diálogo quede encima
    return ctypes.windll.user32.MessageBoxW(0, text, title, flags | MB_SETFOREGROUND)


def ask_update_dialog(info: dict) -> bool:
    """Ventana nativa de Windows preguntando si instalar la nueva versión.

    Devuelve True solo si el usuario pulsa "Sí". Fuera de Windows devuelve
    False (el aviso por consola sigue funcionando).
    """
    if os.name != "nt":
        return False
    try:
        MB_YESNO, MB_ICONQUESTION, IDYES = 0x4, 0x20, 6
        answer = _message_box(
            f"Hay una nueva versión disponible: v{info['latest']} "
            f"(actual: v{info['current']}).\n\n"
            "¿Descargarla ahora? Se descarga en segundo plano mientras usas "
            "el programa y te avisará cuando esté lista para instalar.",
            "spotify2soulseek — Actualización disponible",
            MB_YESNO | MB_ICONQUESTION,
        )
        return answer == IDYES
    except Exception:
        return False


def ask_install_ready_dialog(version: str) -> bool:
    """Ventana nativa: la descarga terminó; ¿instalar y reiniciar ya?"""
    if os.name != "nt":
        return False
    try:
        MB_YESNO, MB_ICONINFORMATION, IDYES = 0x4, 0x40, 6
        answer = _message_box(
            f"La versión v{version} está descargada y lista.\n\n"
            "¿Instalar y reiniciar ahora? El programa se cerrará y volverá a "
            "abrirse actualizado (las descargas en curso se interrumpen).\n\n"
            "Si eliges «No», se instalará al cerrar el programa.",
            "spotify2soulseek — Actualización lista",
            MB_YESNO | MB_ICONINFORMATION,
        )
        return answer == IDYES
    except Exception:
        return False


def show_update_dialog(title: str, text: str, error: bool = False) -> None:
    """Ventana nativa informativa (resultado de la actualización)."""
    if os.name != "nt":
        return
    try:
        icon = 0x10 if error else 0x40  # ICONERROR / ICONINFORMATION
        _message_box(text, title, 0x0 | icon)  # MB_OK
    except Exception:
        pass


def _extract_release(zip_path: Path, dest: Path) -> Path | None:
    """Descomprime el zip y devuelve la carpeta que contiene el exe."""
    shutil.rmtree(dest, ignore_errors=True)
    try:
        with zipfile.ZipFile(zip_path) as archive:
            archive.extractall(dest)
    except (OSError, zipfile.BadZipFile) as exc:
        console_print(f"[update] El archivo descargado no es válido: {exc}")
        return None
    # El zip puede traer la carpeta "spotify2soulseek/" o los archivos sueltos.
    for candidate in (dest, *[p for p in dest.iterdir() if p.is_dir()]):
        if (candidate / EXE_ASSET_NAME).is_file():
            return candidate
    console_print(f"[update] El zip no contiene {EXE_ASSET_NAME}.")
    return None


def download_update(info: dict, progress: Callable[[int], None] | None = None) -> Path | None:
    """Descarga y descomprime el release junto a la app. Devuelve la carpeta con
    los archivos nuevos, o ``None`` si algo falló. No toca la app en marcha."""
    console_print(f"[update] Descargando v{info['latest']} (actual: v{info['current']})...")
    app_dir = target_exe_path().parent
    zip_path = app_dir / _UPDATE_ZIP
    for name in (_UPDATE_VERSION, _UPDATE_FAILED):
        (app_dir / name).unlink(missing_ok=True)
    if not download_exe(info["download_url"], zip_path, progress=progress):
        return None
    source = _extract_release(zip_path, app_dir / _UPDATE_DIR)
    if source is not None:
        zip_path.unlink(missing_ok=True)  # ya descomprimido
        (app_dir / _UPDATE_VERSION).write_text(f"{info['latest']}\n{source}\n", encoding="utf-8")
    return source


def write_update_script(source: Path, relaunch_app: bool = True) -> Path:
    """Escribe el ``.cmd`` que, cuando este proceso termine, copia ``source``
    sobre la app y (si ``relaunch_app``) la vuelve a abrir.

    - Espera como mucho ~60 s a que el proceso salga; después lo fuerza.
    - Si robocopy falla (código >= 8) deja ``_update_failed.txt`` y conserva los
      archivos descargados: la app (que se reabre igualmente) ofrece reintentar.
    - Todo queda en ``_update.log`` para poder diagnosticar.
    """
    target = target_exe_path()
    app_dir = target.parent
    log = app_dir / _UPDATE_LOG
    failed = app_dir / _UPDATE_FAILED
    lines = [
        "@echo off",
        "setlocal",
        # Rutas completas: si Git está en el PATH, "find"/"timeout" serían las de Unix.
        'set "SYS=%SystemRoot%\\System32"',
        f"set PID={os.getpid()}",
        "set /a TRIES=0",
        f'echo [%date% %time%] Esperando a que termine el proceso %PID%... > "{log}"',
        ":wait",
        '"%SYS%\\tasklist.exe" /FI "PID eq %PID%" /NH | "%SYS%\\findstr.exe" /C:" %PID% " >nul || goto copy',
        "set /a TRIES+=1",
        "if %TRIES% GEQ 60 goto force",
        # ping como pausa de ~1 s: timeout.exe falla sin consola y el bucle giraría sin parar.
        '"%SYS%\\PING.EXE" -n 2 127.0.0.1 >nul',
        "goto wait",
        ":force",
        f'echo [%date% %time%] El proceso no salio: se fuerza el cierre. >> "{log}"',
        '"%SYS%\\taskkill.exe" /F /PID %PID% >nul 2>&1',
        '"%SYS%\\PING.EXE" -n 3 127.0.0.1 >nul',
        ":copy",
        f'echo [%date% %time%] Copiando archivos nuevos... >> "{log}"',
        f'"%SYS%\\robocopy.exe" "{source}" "{app_dir}" /E /R:10 /W:1 /NFL /NDL /NJH /NP >> "{log}" 2>&1',
        "if errorlevel 8 goto failed",
        f'rmdir /S /Q "{app_dir / _UPDATE_DIR}"',
        f'del /Q "{app_dir / _UPDATE_ZIP}" "{app_dir / _UPDATE_VERSION}" "{failed}" >nul 2>&1',
        f'echo [%date% %time%] Actualizacion instalada. >> "{log}"',
        "goto relaunch",
        ":failed",
        f'echo [%date% %time%] ERROR: robocopy termino con codigo %ERRORLEVEL%. >> "{log}"',
        f'echo No se pudieron copiar los archivos nuevos (robocopy %ERRORLEVEL%). Revisa {_UPDATE_LOG}. > "{failed}"',
        ":relaunch",
    ]
    if relaunch_app:
        # --from-web: no abrir otra pestaña; --after-restart: esperar a que el puerto quede libre.
        lines.append(f'start "" /D "{app_dir}" "{target}" --from-web --after-restart')
        lines.append(f'echo [%date% %time%] Programa relanzado. >> "{log}"')
    lines += [
        # Borrarse a sí mismo sin el error "The batch file cannot be found".
        '(goto) 2>nul & del "%~f0"',
    ]
    script = app_dir / _UPDATE_SCRIPT
    # newline="" evita que Python vuelva a convertir los \r\n (quedaría "\r\r\n" y cmd
    # leería un \r pegado a cada valor, por ejemplo al PID, y esperaría para siempre).
    script.write_text(
        "\r\n".join(lines) + "\r\n",
        encoding="mbcs" if os.name == "nt" else "utf-8",
        newline="",
    )
    return script


def prepare_update(info: dict) -> Path | None:
    """Descarga el release y escribe el script que lo instala y reabre la app.
    Devuelve la ruta del script, o ``None`` si algo falló.

    El caller debe cerrar las demás instancias, lanzar ``launch_update_script``
    y salir del proceso actual a continuación.
    """
    source = download_update(info)
    return write_update_script(source) if source else None


def launch_update_script(script: Path) -> None:
    """Lanza el script de instalación desacoplado de este proceso.

    CREATE_NO_WINDOW (consola oculta), no DETACHED_PROCESS: lanzado desde el exe
    sin consola, un cmd.exe sin ninguna consola termina en el acto (las tuberías
    tasklist | findstr fallan) y la actualización nunca se instalaba.
    """
    creationflags = (
        getattr(subprocess, "CREATE_NO_WINDOW", 0)
        | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0)
    )
    subprocess.Popen(
        ["cmd.exe", "/c", str(script)],
        cwd=str(script.parent),
        creationflags=creationflags,
        close_fds=True,
    )


class PendingUpdate:
    """Actualización descargada en segundo plano mientras se usa el programa.

    Estados: ``idle`` → ``downloading`` → ``ready`` (o ``error``). Cuando está
    lista se instala al cerrar el programa (``install(relaunch_app=False)``) o
    al pulsar «Instalar y reiniciar ahora» (``install(relaunch_app=True)``).
    ``install_error`` guarda por qué falló la última instalación (sigue ``ready``
    para poder reintentarla desde la interfaz).
    """

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self.state = "idle"
        self.version = ""
        self.progress = 0
        self.error = ""
        self.install_error = ""
        self._source: Path | None = None
        self.on_ready: Callable[[str], None] | None = None

    def snapshot(self) -> dict:
        with self._lock:
            return {
                "state": self.state,
                "version": self.version,
                "progress": self.progress,
                "error": self.error,
                "install_error": self.install_error,
            }

    def is_ready(self) -> bool:
        with self._lock:
            return self.state == "ready" and self._source is not None

    def is_busy(self) -> bool:
        with self._lock:
            return self.state in ("downloading", "ready")

    def restore(self, app_dir: Path) -> bool:
        """Al arrancar: recupera una actualización ya descargada y sin instalar
        (cerrada antes de instalarla o con una instalación fallida)."""
        try:
            version, source_str = (app_dir / _UPDATE_VERSION).read_text(encoding="utf-8").splitlines()[:2]
        except (OSError, ValueError):
            return False
        source = Path(source_str)
        if not is_newer(version, APP_VERSION) or not (source / EXE_ASSET_NAME).is_file():
            return False
        failed = app_dir / _UPDATE_FAILED
        install_error = ""
        try:
            install_error = failed.read_text(encoding="mbcs" if os.name == "nt" else "utf-8").strip()
            failed.unlink()
        except OSError:
            pass
        with self._lock:
            self.state, self.version, self.progress, self.error = "ready", version, 100, ""
            self.install_error = install_error
            self._source = source
        console_print(f"[update] v{version} descargada y pendiente de instalar.")
        return True

    def start(self, info: dict, force: bool = False) -> bool:
        """Empieza a descargar ``info['latest']`` (si no se está ya). False si no hay zip.
        ``force`` vuelve a descargarla aunque ya esté lista (p. ej. si falló al instalar).
        En desarrollo (sin empaquetar) no hace nada: no hay exe que actualizar."""
        if not is_frozen() or not info.get("download_url"):
            return False
        with self._lock:
            if self.version == info["latest"] and (
                self.state == "downloading" or (self.state == "ready" and not force)
            ):
                return True
            self.state, self.version, self.progress, self.error = "downloading", info["latest"], 0, ""
            self.install_error = ""
            self._source = None
        threading.Thread(target=self._download, args=(info,), daemon=True).start()
        return True

    def _set_progress(self, percent: int) -> None:
        with self._lock:
            self.progress = min(percent, 99)  # 100 = descomprimido y listo

    def _download(self, info: dict) -> None:
        try:
            source = download_update(info, progress=self._set_progress)
        except Exception as exc:  # disco lleno, permisos...
            console_print(f"[update] Error preparando la actualización: {exc}")
            source = None
        with self._lock:
            if source is None:
                self.state = "error"
                self.error = "No se pudo descargar la actualización. Revisa la conexión y vuelve a intentarlo."
            else:
                self.state, self.progress, self._source = "ready", 100, source
        if source is not None:
            console_print(f"[update] v{info['latest']} lista para instalar.")
            if self.on_ready:
                try:
                    self.on_ready(info["latest"])
                except Exception as exc:
                    console_print(f"[update] Aviso de actualización lista falló: {exc}")

    def install(self, relaunch_app: bool) -> bool:
        """Lanza el script de instalación (el caller debe salir justo después).
        False si no hay nada listo o falló."""
        if not is_frozen():
            return False
        with self._lock:
            source = self._source if self.state == "ready" else None
        if source is None or not (source / EXE_ASSET_NAME).is_file():
            with self._lock:
                self.state, self._source = "error", None
                self.error = "Los archivos descargados ya no están. Descarga la actualización de nuevo."
            return False
        try:
            script = write_update_script(source, relaunch_app=relaunch_app)
            stop_other_instances(target_exe_path().name)
            launch_update_script(script)
        except OSError as exc:
            console_print(f"[update] No se pudo lanzar la instalación: {exc}")
            with self._lock:
                self.install_error = f"No se pudo lanzar la instalación: {exc}"
            return False
        console_print(f"[update] Instalando v{self.version}...")
        return True


PENDING = PendingUpdate()


def cli_check_update() -> int:
    """``--check-update``: report whether a newer release exists."""
    info = check_latest_release()
    if info is None:
        console_print("[update] No se pudo consultar GitHub (sin releases o sin conexión).")
        return 1
    if info["update_available"]:
        console_print(
            f"[update] Nueva versión disponible: v{info['latest']} "
            f"(actual: v{info['current']})."
        )
        console_print(f"[update] Ejecuta '{EXE_ASSET_NAME} --update' para instalarla.")
    else:
        console_print(f"[update] Ya estás en la última versión (v{info['current']}).")
    return 0


def cli_self_update() -> int:
    """``--update``: download the newest exe and swap it in place."""
    info = check_latest_release()
    if info is None:
        console_print("[update] No se pudo consultar GitHub (sin releases o sin conexión).")
        return 1
    if not info["update_available"]:
        console_print(f"[update] Ya estás en la última versión (v{info['current']}).")
        return 0
    if not info["download_url"]:
        console_print(
            f"[update] El release {info['latest']} no incluye {ZIP_ASSET_NAME}."
        )
        return 1

    if not is_frozen():
        # Dev mode: refresca dist/spotify2soulseek/ (ahí no corre nada nuestro).
        console_print(f"[update] Actualizando v{info['current']} -> v{info['latest']}...")
        target = target_exe_path()
        target.parent.mkdir(parents=True, exist_ok=True)
        zip_path = target.parent / _UPDATE_ZIP
        if not download_exe(info["download_url"], zip_path):
            return 1
        source = _extract_release(zip_path, target.parent / _UPDATE_DIR)
        if source is None:
            return 1
        stop_other_instances(EXE_ASSET_NAME)
        try:
            shutil.copytree(source, target.parent, dirs_exist_ok=True)
        except OSError as exc:
            console_print(f"[update] No se pudo escribir {target.parent}: {exc}")
            return 1
        finally:
            shutil.rmtree(target.parent / _UPDATE_DIR, ignore_errors=True)
            zip_path.unlink(missing_ok=True)
        console_print(f"[update] Actualizado a v{info['latest']} en {target.parent}")
        return 0

    script = prepare_update(info)
    if script is None:
        return 1
    stop_other_instances(target_exe_path().name)
    launch_update_script(script)
    console_print(f"[update] Instalando v{info['latest']}. La app se reabrirá sola...")
    return 0
